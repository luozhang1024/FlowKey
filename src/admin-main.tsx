import React from "react";
import { createRoot } from "react-dom/client";
import { PlatformGate } from "./PlatformAuth";
import { AdminDashboard } from "./AdminDashboard";
import "./style.css";

createRoot(document.getElementById("root")!).render(
  <PlatformGate adminOnly>
    <AdminDashboard />
  </PlatformGate>,
);
