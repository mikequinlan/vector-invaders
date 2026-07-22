import type { Metadata } from "next";
import { VectorInvadersGame } from "./vector-invaders-game";

export const metadata: Metadata = {
  title: "Vector Invaders — Play in your browser",
  description:
    "A complete vector-arcade shooter with destructible shields, diving invaders, procedural audio, and touch controls.",
};

export default function Home() {
  return <VectorInvadersGame />;
}
