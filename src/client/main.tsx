import { createRoot } from "react-dom/client";
import "@fontsource-variable/anybody/standard.css";
import "@fontsource-variable/onest/wght.css";
import "./styles.css";
import { App } from "./App.tsx";
import { Legal } from "./Legal.tsx";

const page = location.pathname.replace(/\/$/, "");
createRoot(document.getElementById("root")!).render(page === "/privacy" || page === "/rules" ? <Legal page={page} /> : <App />);
