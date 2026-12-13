import http from "k6/http";
import ws from "k6/ws";
import { check, sleep } from "k6";
import { SharedArray } from "k6/data";
import { Counter, Trend } from "k6/metrics";

const SEED = new SharedArray("seed", function () {
  return [JSON.parse(open("/scripts/tokens.json"))];
})[0];

const BASE_HTTP = __ENV.BASE_HTTP || "http://host.docker.internal:5179";
const BASE_WS = __ENV.BASE_WS || "ws://host.docker.internal:5179";
const MODE = __ENV.LOAD_MODE || "load";

const dmWsEvents = new Counter("dm_ws_events_received");
const dmConversationsTrend = new Trend("dm_conversations_ms", true);
const dmMessagesTrend = new Trend("dm_messages_ms", true);
const boardTasksTrend = new Trend("board_tasks_ms", true);
const chatsListTrend = new Trend("chats_list_ms", true);

export const options = {
  scenarios:
    MODE === "smoke"
      ? {
          rest_mix: {
            executor: "constant-vus",
            vus: 4,
            duration: "15s",
            exec: "restFlow",
          },
          dm_websocket: {
            executor: "constant-vus",
            vus: 4,
            duration: "15s",
            exec: "wsFlow",
          },
        }
      : {
          rest_mix: {
            executor: "ramping-vus",
            startVUs: 5,
            stages: [
              { duration: "10s", target: 25 },
              { duration: "20s", target: 60 },
              { duration: "15s", target: 100 },
              { duration: "10s", target: 0 },
            ],
            exec: "restFlow",
          },
          dm_websocket: {
            executor: "ramping-vus",
            startVUs: 5,
            stages: [
              { duration: "10s", target: 20 },
              { duration: "35s", target: 40 },
              { duration: "10s", target: 0 },
            ],
            exec: "wsFlow",
          },
        },
  thresholds: {
    http_req_failed: ["rate<0.01"],
    http_req_duration: ["p(95)<500"],
    checks: ["rate>0.99"],
  },
};

function pickRandom(arr) {
  return arr[Math.floor(Math.random() * arr.length)];
}

export function restFlow() {
  const users = SEED.users;
  const me = users[__VU % users.length];
  let peer = pickRandom(users);
  if (peer.username === me.username) {
    peer = users[(users.indexOf(me) + 1) % users.length];
  }
  const headers = {
    Authorization: `Bearer ${me.token}`,
    "Content-Type": "application/json",
  };

  // 1. Auth /me
  const rMe = http.get(`${BASE_HTTP}/api/auth/me`, { headers, tags: { name: "GET /api/auth/me" } });
  check(rMe, { "auth/me 200": (r) => r.status === 200 });

  // 2. Chats list + messages
  const rChats = http.get(`${BASE_HTTP}/api/chats`, { headers, tags: { name: "GET /api/chats" } });
  chatsListTrend.add(rChats.timings.duration);
  check(rChats, { "chats 200": (r) => r.status === 200 });

  if (me.chat_ids && me.chat_ids.length > 0) {
    const cid = pickRandom(me.chat_ids);
    const rChatMsgs = http.get(`${BASE_HTTP}/api/chats/${cid}/messages?limit=50`, {
      headers,
      tags: { name: "GET /api/chats/:id/messages" },
    });
    check(rChatMsgs, { "chat messages 200": (r) => r.status === 200 });
  }

  // 3. Board tasks + single task
  const rTasks = http.get(`${BASE_HTTP}/api/board-tasks`, {
    headers,
    tags: { name: "GET /api/board-tasks" },
  });
  boardTasksTrend.add(rTasks.timings.duration);
  check(rTasks, { "board-tasks 200": (r) => r.status === 200 });

  if (SEED.task_ids && SEED.task_ids.length > 0) {
    const tid = pickRandom(SEED.task_ids);
    const rTask = http.get(`${BASE_HTTP}/api/board-tasks/${tid}`, {
      headers,
      tags: { name: "GET /api/board-tasks/:id" },
    });
    check(rTask, { "board-task detail 200": (r) => r.status === 200 });
  }

  // 4. DM conversations + messages + occasional write
  const rConvs = http.get(`${BASE_HTTP}/api/dm/conversations`, {
    headers,
    tags: { name: "GET /api/dm/conversations" },
  });
  dmConversationsTrend.add(rConvs.timings.duration);
  check(rConvs, { "dm conversations 200": (r) => r.status === 200 });

  const rDmMsgs = http.get(`${BASE_HTTP}/api/dm/messages/${peer.username}?limit=50`, {
    headers,
    tags: { name: "GET /api/dm/messages/:peer" },
  });
  dmMessagesTrend.add(rDmMsgs.timings.duration);
  check(rDmMsgs, { "dm messages 200": (r) => r.status === 200 });

  if (__ITER % 5 === 0) {
    const rSend = http.post(
      `${BASE_HTTP}/api/dm/messages/${peer.username}`,
      JSON.stringify({ content: `[LOAD] k6 msg vu=${__VU} iter=${__ITER}` }),
      { headers, tags: { name: "POST /api/dm/messages/:peer" } }
    );
    check(rSend, { "dm send 201": (r) => r.status === 201 });
  }

  // 5. Profile lookup
  const rProf = http.get(`${BASE_HTTP}/api/users/${peer.username}/profile`, {
    headers,
    tags: { name: "GET /api/users/:username/profile" },
  });
  check(rProf, { "profile 200": (r) => r.status === 200 });

  sleep(0.2);
}

export function wsFlow() {
  const users = SEED.users;
  const me = users[__VU % users.length];
  const url = `${BASE_WS}/dm-socket.io/?EIO=4&transport=websocket`;

  const res = ws.connect(url, {}, function (socket) {
    socket.on("open", function () {
      // Socket.IO v4: wait for Engine.IO '0{...}' then send '40{"token":"..."}'
    });

    socket.on("message", function (msg) {
      if (msg.startsWith("0")) {
        socket.send(`40${JSON.stringify({ token: me.token })}`);
      } else if (msg === "2") {
        socket.send("3");
      } else if (msg.startsWith("42")) {
        dmWsEvents.add(1);
      }
    });

    socket.setTimeout(function () {
      socket.close();
    }, 12000);
  });

  check(res, { "ws status 101": (r) => r && r.status === 101 });
  sleep(0.5);
}
