import React, { useState } from "react";
import { api, setStoredToken } from "../../shared/api/client";
import { User } from "../../shared/types";
import { IconEye, IconEyeOff, IconLoader } from "../../shared/ui/Icons";

interface AuthScreenProps {
  onAuthenticated: (user: User) => void;
}

export function AuthScreen({ onAuthenticated }: AuthScreenProps) {
  const [authMode, setAuthMode] = useState<"login" | "register">("login");
  const [username, setUsername] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setAuthError(null);
    setSubmitting(true);
    try {
      const resp =
        authMode === "register"
          ? await api.register(username.trim(), email.trim(), password)
          : await api.login(email.trim(), password);
      setStoredToken(resp.access_token);
      onAuthenticated(resp.user);
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : "Ошибка авторизации");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="auth-wrapper">
      <div className="auth-card">
        <div className="auth-brand">
          <span className="brand-mark" aria-hidden="true" />
          <h1>AI Rag</h1>
        </div>
        <p className="auth-subtitle">
          Рабочее пространство с RAG-ассистентом, долговременной памятью и канбан-доской
        </p>

        <div className="tabs-row" role="tablist" aria-label="Режим входа">
          <button
            type="button"
            role="tab"
            aria-selected={authMode === "login"}
            className={`tab-btn ${authMode === "login" ? "active" : ""}`}
            onClick={() => {
              setAuthMode("login");
              setAuthError(null);
            }}
          >
            Вход
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={authMode === "register"}
            className={`tab-btn ${authMode === "register" ? "active" : ""}`}
            onClick={() => {
              setAuthMode("register");
              setAuthError(null);
            }}
          >
            Регистрация
          </button>
        </div>

        {authError && (
          <div className="error-banner" role="alert">
            {authError}
          </div>
        )}

        <form onSubmit={handleSubmit} className="auth-form">
          {authMode === "register" && (
            <div className="form-group">
              <label htmlFor="auth-username">Имя пользователя</label>
              <input
                id="auth-username"
                className="field-input"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                placeholder="ivan"
                autoComplete="username"
                required
              />
            </div>
          )}

          <div className="form-group">
            <label htmlFor="auth-email">Email</label>
            <input
              id="auth-email"
              className="field-input"
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="ivan@example.com"
              autoComplete="email"
              required
            />
          </div>

          <div className="form-group">
            <label htmlFor="auth-password">Пароль</label>
            <div className="password-field">
              <input
                id="auth-password"
                className="field-input"
                type={showPassword ? "text" : "password"}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Минимум 6 символов"
                autoComplete={authMode === "register" ? "new-password" : "current-password"}
                required
              />
              <button
                type="button"
                className="password-toggle"
                onClick={() => setShowPassword((v) => !v)}
                aria-label={showPassword ? "Скрыть пароль" : "Показать пароль"}
              >
                {showPassword ? <IconEyeOff size={15} /> : <IconEye size={15} />}
              </button>
            </div>
          </div>

          <button type="submit" className="primary-btn auth-submit" disabled={submitting}>
            {submitting ? (
              <>
                <IconLoader size={15} />
                <span>Подождите...</span>
              </>
            ) : authMode === "register" ? (
              "Создать аккаунт"
            ) : (
              "Войти"
            )}
          </button>
        </form>
      </div>
    </div>
  );
}
