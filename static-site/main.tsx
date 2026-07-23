import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "../app/globals.css";
import { VectorInvadersGame } from "../app/vector-invaders-game";

const rootElement = document.getElementById("root");

if (!rootElement) {
  throw new Error("Vector Invaders static root element is missing");
}

createRoot(rootElement).render(
  <StrictMode>
    <VectorInvadersGame />
  </StrictMode>,
);
