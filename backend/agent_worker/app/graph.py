import json
import logging
import re
import time
from typing import Annotated, Any, TypedDict

from langchain_core.messages import (
    AIMessage,
    BaseMessage,
    HumanMessage,
    SystemMessage,
    ToolMessage,
    trim_messages,
)
from langchain_openai import ChatOpenAI
from langgraph.graph import END, START, StateGraph
from langgraph.graph.message import add_messages
from pydantic import ValidationError

from app.config import settings
from app.guardrails import (
    evaluate_input_guardrail,
    evaluate_output_guardrail,
    wrap_untrusted_tool_output,
)
from app.mcp_client import load_mcp_tools
from app.media import (
    approx_token_count,
    build_multimodal_human_message,
    compact_messages_for_llm,
    extract_attachments_from_tool_output,
)
from app.pinecone_service import PineconeMemoryService
from app.prompts import STATIC_SYSTEM_PROMPT
from app.tools import build_user_tools

logger = logging.getLogger("agent_worker.graph")


class AgentState(TypedDict):
    messages: Annotated[list[BaseMessage], add_messages]
    user_id: int
    username: str
    chat_summary: str
    rag_context: list[dict[str, Any]]
    generated_attachments: list[dict[str, Any]]
    profile_updated: bool
    tools_called: list[str]
    action_retries: int
    trace: list[dict[str, Any]]
    iterations: int
    blocked: bool


MUTATION_CLAIM_RULES: list[tuple[str, str, re.Pattern[str]]] = [
    (
        "task_add_comment",
        "add a task comment",
        re.compile(
            r"(?:добавил[аи]?|оставил[аи]?|написал[аи]?)\s+комментари[йя]|комментари[йя]\s*#\d+|added\s+(?:a\s+)?comment",
            re.IGNORECASE,
        ),
    ),
    (
        "update_my_profile",
        "update the user's profile",
        re.compile(
            r"(?:обновил[аи]?|изменил[аи]?|поменял[аи]?)\s+(?:вашу?\s+)?(?:профиль|должность|позицию|отдел|био|аватар)|updated\s+(?:your\s+)?(?:profile|position|department|bio)",
            re.IGNORECASE,
        ),
    ),
    (
        "task_create",
        "create a task",
        re.compile(
            r"(?:создал[аи]?)\s+(?:новую\s+)?задачу|задача\s*#\d+\s+создана|created\s+(?:a\s+)?(?:new\s+)?task",
            re.IGNORECASE,
        ),
    ),
    (
        "task_update",
        "update a task",
        re.compile(
            r"(?:обновил[аи]?|изменил[аи]?|перенесл[аи]?)\s+задачу|статус\s+задачи\s*#\d+\s+(?:обновлён|изменён)|updated\s+task",
            re.IGNORECASE,
        ),
    ),
    (
        "task_delete_comment",
        "delete a comment",
        re.compile(
            r"(?:удалил[аи]?)\s+комментари[йя]|deleted\s+(?:the\s+)?comment",
            re.IGNORECASE,
        ),
    ),
    (
        "dm_send_message",
        "send a direct message to a colleague",
        re.compile(
            r"(?:отправил[аи]?|написал[аи]?)\s+(?:сообщение|в\s+личные|в\s+лс|коллеге|пользователю)|sent\s+(?:a\s+)?(?:direct\s+)?message",
            re.IGNORECASE,
        ),
    ),
    (
        "dm_forward_message",
        "forward a direct message to a colleague",
        re.compile(
            r"(?:переслал[аи]?)\s+сообщение|forwarded\s+(?:the\s+)?message",
            re.IGNORECASE,
        ),
    ),
    (
        "dm_edit_message",
        "edit a direct message",
        re.compile(
            r"(?:отредактировал[аи]?|изменил[аи]?)\s+сообщение|edited\s+(?:the\s+)?message",
            re.IGNORECASE,
        ),
    ),
    (
        "dm_delete_message",
        "delete a direct message",
        re.compile(
            r"(?:удалил[аи]?)\s+сообщение|deleted\s+(?:the\s+)?message",
            re.IGNORECASE,
        ),
    ),
]


def _detect_unverified_mutation_claim(text: str, tools_called: list[str]) -> tuple[str, str] | None:
    """Return (tool_name, action_desc) if the reply claims a mutation whose tool was not called."""
    called = set(tools_called)
    for tool_name, action_desc, pattern in MUTATION_CLAIM_RULES:
        if tool_name not in called and pattern.search(text):
            return tool_name, action_desc
    return None


async def run_agent_graph(
    user_id: int,
    username: str,
    user_message: str,
    history: list[dict[str, str]],
    pinecone_svc: PineconeMemoryService,
    chat_summary: str = "",
    attachments: list[dict[str, Any]] | None = None,
    chat_id: str = "",
) -> dict[str, Any]:
    built_in_tools = build_user_tools(
        user_id=user_id, username=username, pinecone_svc=pinecone_svc, chat_id=chat_id
    )
    mcp_tools = await load_mcp_tools()
    tools = [*built_in_tools, *mcp_tools]
    tools_by_name = {t.name: t for t in tools}

    llm = ChatOpenAI(
        base_url=settings.LM_STUDIO_BASE_URL,
        api_key="lm-studio",
        model=settings.LM_STUDIO_CHAT_MODEL,
        temperature=0.2,
    ).bind_tools(tools)

    async def input_guardrail_node(state: AgentState) -> dict[str, Any]:
        trace = list(state.get("trace", []))
        blocked, refusal_text, entry = await evaluate_input_guardrail(user_message)
        trace.append({"step": len(trace) + 1, **entry})
        if blocked and refusal_text:
            return {"blocked": True, "messages": [AIMessage(content=refusal_text)], "trace": trace}
        return {"blocked": False, "trace": trace}

    def after_input_guardrail(state: AgentState) -> str:
        return END if state.get("blocked") else "rag_retrieve"

    async def rag_retrieve_node(state: AgentState) -> dict[str, Any]:
        started = time.perf_counter()
        trace = list(state.get("trace", []))
        try:
            matches = await pinecone_svc.query_memory(
                user_id=state["user_id"],
                username=state["username"],
                query=user_message,
                top_k=3,
                min_score=settings.RAG_MIN_SCORE,
            )
            duration_ms = round((time.perf_counter() - started) * 1000, 1)
            trace.append(
                {
                    "step": len(trace) + 1,
                    "node": "rag_retrieve",
                    "status": "ok",
                    "duration_ms": duration_ms,
                    "details": {
                        "namespace": state["username"],
                        "min_score": settings.RAG_MIN_SCORE,
                        "matches_count": len(matches),
                        "matches": matches,
                    },
                }
            )
            return {"rag_context": matches, "trace": trace}
        except Exception as exc:
            logger.error("RAG retrieval failed for user=%s: %s", state["username"], exc)
            duration_ms = round((time.perf_counter() - started) * 1000, 1)
            trace.append(
                {
                    "step": len(trace) + 1,
                    "node": "rag_retrieve",
                    "status": "error",
                    "duration_ms": duration_ms,
                    "details": {"error": str(exc)},
                }
            )
            return {"rag_context": [], "trace": trace}

    async def agent_llm_node(state: AgentState) -> dict[str, Any]:
        started = time.perf_counter()
        trace = list(state.get("trace", []))
        rag_items = state.get("rag_context", [])
        if rag_items:
            rag_block = "\n".join(
                f"- [{item['category']}] {item['text']} (score={item['score']})"
                for item in rag_items
            )
        else:
            rag_block = "(no relevant memories found yet)"

        static_sys = SystemMessage(content=STATIC_SYSTEM_PROMPT)
        summary_line = (
            f"Previous conversation summary:\n{state['chat_summary']}\n\n"
            if state.get("chat_summary")
            else ""
        )
        dynamic_ctx = SystemMessage(
            content=(
                f"Active user: {state['username']} (profile/user ID: {state['user_id']})\n\n"
                f"{summary_line}"
                f"<user_memory_data>\n{rag_block}\n</user_memory_data>"
            )
        )

        compacted_history = compact_messages_for_llm(state["messages"])
        trimmed_history = trim_messages(
            compacted_history,
            max_tokens=settings.HISTORY_TOKEN_BUDGET,
            token_counter=approx_token_count,
            strategy="last",
            include_system=False,
            allow_partial=False,
        )

        response: AIMessage = await llm.ainvoke([static_sys, dynamic_ctx, *trimmed_history])
        duration_ms = round((time.perf_counter() - started) * 1000, 1)

        tool_calls_summary = [
            {"id": tc.get("id"), "name": tc.get("name"), "args": tc.get("args")}
            for tc in (response.tool_calls or [])
        ]

        trace.append(
            {
                "step": len(trace) + 1,
                "node": "agent_llm",
                "status": "ok",
                "duration_ms": duration_ms,
                "details": {
                    "model": settings.LM_STUDIO_CHAT_MODEL,
                    "decision": "tool_call" if tool_calls_summary else "final_answer",
                    "tool_calls": tool_calls_summary,
                },
            }
        )

        return {
            "messages": [response],
            "trace": trace,
            "iterations": state.get("iterations", 0) + 1,
        }

    async def tools_executor_node(state: AgentState) -> dict[str, Any]:
        trace = list(state.get("trace", []))
        last_message = state["messages"][-1]
        tool_messages: list[BaseMessage] = []
        discovered_attachments: list[dict[str, Any]] = []
        generated_attachments = list(state.get("generated_attachments", []))
        profile_updated = bool(state.get("profile_updated", False))
        tools_called = list(state.get("tools_called", []))

        if not isinstance(last_message, AIMessage) or not last_message.tool_calls:
            return {"messages": [], "trace": trace}

        for tc in last_message.tool_calls:
            tc_name = tc.get("name", "")
            tc_args = tc.get("args", {})
            tc_id = tc.get("id", "")
            started = time.perf_counter()

            tool = tools_by_name.get(tc_name)
            if tool is None:
                logger.warning("LLM called unknown tool '%s'", tc_name)
                duration_ms = round((time.perf_counter() - started) * 1000, 1)
                err = f"Unknown tool '{tc_name}'"
                trace.append(
                    {
                        "step": len(trace) + 1,
                        "node": "tool_execution",
                        "status": "validation_error",
                        "duration_ms": duration_ms,
                        "details": {
                            "tool_name": tc_name,
                            "raw_args": tc_args,
                            "validation": "failed",
                            "errors": [err],
                        },
                    }
                )
                tool_messages.append(
                    ToolMessage(content=json.dumps({"error": err}), tool_call_id=tc_id)
                )
                continue

            validated_args: dict[str, Any] = tc_args if isinstance(tc_args, dict) else {}
            if tool.args_schema is not None and hasattr(tool.args_schema, "model_validate"):
                try:
                    validated_model = tool.args_schema.model_validate(tc_args)
                    validated_args = validated_model.model_dump()
                except ValidationError as exc:
                    logger.warning("Tool '%s' argument validation failed: %s", tc_name, exc.errors())
                    duration_ms = round((time.perf_counter() - started) * 1000, 1)
                    errors = [
                        {"loc": ".".join(str(x) for x in e["loc"]), "msg": e["msg"], "type": e["type"]}
                        for e in exc.errors()
                    ]
                    trace.append(
                        {
                            "step": len(trace) + 1,
                            "node": "tool_execution",
                            "status": "validation_error",
                            "duration_ms": duration_ms,
                            "details": {
                                "tool_name": tc_name,
                                "raw_args": tc_args,
                                "validation": "failed",
                                "errors": errors,
                            },
                        }
                    )
                    tool_messages.append(
                        ToolMessage(
                            content=json.dumps(
                                {
                                    "validation_error": "Arguments failed Pydantic validation",
                                    "errors": errors,
                                },
                                ensure_ascii=False,
                            ),
                            tool_call_id=tc_id,
                        )
                    )
                    continue

            try:
                # Security: force-inject verified JWT user_id / username for profile, comment, and DM ownership
                if tc_name in {"get_my_profile", "update_my_profile", "analyze_my_profile_photo"}:
                    validated_args["user_id"] = state["user_id"]
                if tc_name == "task_delete_comment":
                    validated_args["author_username"] = state["username"]
                if tc_name in {
                    "dm_list_conversations",
                    "dm_get_messages",
                    "dm_edit_message",
                    "dm_delete_message",
                    "dm_react_message",
                    "dm_forward_message",
                }:
                    validated_args["username"] = state["username"]
                if tc_name == "dm_send_message":
                    validated_args["sender_username"] = state["username"]

                output = await tool.ainvoke(validated_args)
                duration_ms = round((time.perf_counter() - started) * 1000, 1)
                try:
                    parsed_output = json.loads(output)
                except Exception:
                    parsed_output = output

                if tc_name.startswith("task_") or tc_name.startswith("dm_") or tc_name == "analyze_my_profile_photo":
                    discovered_attachments.extend(
                        extract_attachments_from_tool_output(parsed_output)
                    )
                if tc_name == "update_my_profile":
                    profile_updated = True
                tools_called.append(tc_name)
                if tc_name == "generate_images" and isinstance(parsed_output, dict):
                    for img in parsed_output.get("images", []):
                        if isinstance(img, dict) and img.get("url") and len(generated_attachments) < 2:
                            generated_attachments.append(img)

                trace.append(
                    {
                        "step": len(trace) + 1,
                        "node": "tool_execution",
                        "status": "ok",
                        "duration_ms": duration_ms,
                        "details": {
                            "tool_name": tc_name,
                            "validated_args": validated_args,
                            "validation": "passed",
                            "output": parsed_output,
                        },
                    }
                )
                safe_tool_content = wrap_untrusted_tool_output(tc_name, str(output))
                tool_messages.append(ToolMessage(content=safe_tool_content, tool_call_id=tc_id))
            except Exception as exc:
                logger.error("Tool '%s' execution error: %s", tc_name, exc)
                duration_ms = round((time.perf_counter() - started) * 1000, 1)
                trace.append(
                    {
                        "step": len(trace) + 1,
                        "node": "tool_execution",
                        "status": "error",
                        "duration_ms": duration_ms,
                        "details": {
                            "tool_name": tc_name,
                            "validated_args": validated_args,
                            "error": str(exc),
                        },
                    }
                )
                tool_messages.append(
                    ToolMessage(content=json.dumps({"error": str(exc)}), tool_call_id=tc_id)
                )

        if discovered_attachments:
            tool_messages.append(
                await build_multimodal_human_message(
                    "Attached images retrieved from the task/comments for visual analysis:",
                    discovered_attachments[:10],
                )
            )

        return {
            "messages": tool_messages,
            "trace": trace,
            "generated_attachments": generated_attachments[:2],
            "profile_updated": profile_updated,
            "tools_called": tools_called,
        }

    async def action_retry_node(state: AgentState) -> dict[str, Any]:
        last_msg = state["messages"][-1]
        content = last_msg.content if isinstance(last_msg.content, str) else str(last_msg.content)
        claim = _detect_unverified_mutation_claim(content, state.get("tools_called", []))
        tool_hint = claim[0] if claim else "the required tool"
        action_desc = claim[1] if claim else "perform that action"
        logger.warning(
            "Detected unverified mutation claim without tool call (%s); forcing retry",
            tool_hint,
        )
        trace = list(state.get("trace", []))
        trace.append(
            {
                "step": len(trace) + 1,
                "node": "action_verification",
                "status": "retry",
                "details": {"expected_tool": tool_hint, "reason": "claimed_without_tool_call"},
            }
        )
        correction = HumanMessage(
            content=(
                f"[System verification]: You claimed you completed an action ({action_desc}), "
                f"but you did NOT call `{tool_hint}` in this turn. "
                f"Do NOT fabricate IDs or claim success without executing the tool. "
                f"Call `{tool_hint}` right now with the required arguments."
            )
        )
        return {
            "messages": [correction],
            "action_retries": state.get("action_retries", 0) + 1,
            "trace": trace,
        }

    async def output_guardrail_node(state: AgentState) -> dict[str, Any]:
        trace = list(state.get("trace", []))
        last_msg = state["messages"][-1]
        content = last_msg.content if isinstance(last_msg.content, str) else str(last_msg.content)

        redacted, cleaned, entry = evaluate_output_guardrail(content)
        trace.append({"step": len(trace) + 1, **entry})
        if redacted:
            return {"messages": [AIMessage(content=cleaned)], "trace": trace}
        return {"trace": trace}

    def should_continue(state: AgentState) -> str:
        last_message = state["messages"][-1]
        if isinstance(last_message, AIMessage) and last_message.tool_calls:
            return "tools_executor"
        content = last_message.content if isinstance(last_message.content, str) else str(last_message.content)
        if state.get("action_retries", 0) < 1 and _detect_unverified_mutation_claim(
            content, state.get("tools_called", [])
        ):
            return "action_retry"
        return "output_guardrail"

    builder = StateGraph(AgentState)
    builder.add_node("input_guardrail", input_guardrail_node)
    builder.add_node("rag_retrieve", rag_retrieve_node)
    builder.add_node("agent_llm", agent_llm_node)
    builder.add_node("tools_executor", tools_executor_node)
    builder.add_node("action_retry", action_retry_node)
    builder.add_node("output_guardrail", output_guardrail_node)

    builder.add_edge(START, "input_guardrail")
    builder.add_conditional_edges(
        "input_guardrail",
        after_input_guardrail,
        {"rag_retrieve": "rag_retrieve", END: END},
    )
    builder.add_edge("rag_retrieve", "agent_llm")
    builder.add_conditional_edges(
        "agent_llm",
        should_continue,
        {
            "tools_executor": "tools_executor",
            "action_retry": "action_retry",
            "output_guardrail": "output_guardrail",
        },
    )
    builder.add_edge("tools_executor", "agent_llm")
    builder.add_edge("action_retry", "agent_llm")
    builder.add_edge("output_guardrail", END)

    graph = builder.compile()

    initial_messages: list[BaseMessage] = []
    for item in history:
        if item.get("role") == "user":
            initial_messages.append(HumanMessage(content=item["content"]))
        elif item.get("role") == "assistant":
            initial_messages.append(AIMessage(content=item["content"]))
    initial_messages.append(
        await build_multimodal_human_message(user_message, attachments or [])
    )

    final_state = await graph.ainvoke(
        {
            "messages": initial_messages,
            "user_id": user_id,
            "username": username,
            "chat_summary": chat_summary,
            "rag_context": [],
            "generated_attachments": [],
            "profile_updated": False,
            "tools_called": [],
            "action_retries": 0,
            "trace": [],
            "iterations": 0,
            "blocked": False,
        },
        config={"recursion_limit": 200},
    )

    final_msg = final_state["messages"][-1]
    reply_text = final_msg.content if isinstance(final_msg.content, str) else str(final_msg.content)

    return {
        "reply": reply_text,
        "attachments": final_state.get("generated_attachments", []),
        "profile_updated": bool(final_state.get("profile_updated", False)),
        "trace": final_state.get("trace", []),
    }
