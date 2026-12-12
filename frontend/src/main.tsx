import React from "react";
import ReactDOM from "react-dom/client";
import { App } from "./app/App";
import { StoreProvider } from "./app/providers/StoreProvider";
import "./shared/styles/styles.css";

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <StoreProvider>
      <App />
    </StoreProvider>
  </React.StrictMode>
);
