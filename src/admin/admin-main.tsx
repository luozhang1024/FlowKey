import React from "react";
import { createRoot } from "react-dom/client";
import { PlatformGate } from "../shared/PlatformAuth";
import { AdminDashboard } from "./AdminDashboard";
import "../shared/style.css";

createRoot(document.getElementById("root")!).render(
  <PlatformGate adminOnly>
    <AdminDashboard />
  </PlatformGate>,
);
