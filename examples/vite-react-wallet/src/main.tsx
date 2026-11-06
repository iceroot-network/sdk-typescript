// src/main.tsx
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { IceRootError } from "@iceroot-network/sdk";
import { App } from "./App";
import { openSession } from "./chain";
import "./styles.css";

const root = createRoot(document.getElementById("root")!);
openSession().then(
  (session) =>
    root.render(
      <StrictMode>
        <App session={session} />
      </StrictMode>,
    ),
  (error: unknown) =>
    root.render(
      <p role="alert">
        {error instanceof IceRootError && error.code === "WrongChain"
          ? "The devnet was reset. Clear its saved identity to continue."
          : "The network is unavailable. Reload to try again."}
      </p>,
    ),
);
