import { createRoot } from "react-dom/client";
import { SubscriptionPage } from "./SubscriptionPage";
import "./style.css";
import { PlatformGate } from "./PlatformAuth";

createRoot(document.getElementById("root")!).render(
  <PlatformGate>
    <SubscriptionPage />
  </PlatformGate>,
);
