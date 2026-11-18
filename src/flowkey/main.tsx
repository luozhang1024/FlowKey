import React from "react";
import { createRoot } from "react-dom/client";
import { FlowKey } from "./FlowKey";
import "./flowkey.css";
import "./companion.css";
import "./composer.css";

createRoot(document.getElementById("root")!).render(<FlowKey />);
