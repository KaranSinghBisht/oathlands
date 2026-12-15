import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import "./styles/base.css";
import "./styles/watch.css";
import "./styles/panels.css";
import "./styles/map.css";
import "./styles/landing.css";
import "./styles/states.css";
import "./styles/replay.css";
import "./styles/stream.css";
import "./styles/stream-cards.css";
import "./styles/stream-small.css";

const root = document.getElementById("root");
if (!root) throw new Error("Missing #root element");
createRoot(root).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
