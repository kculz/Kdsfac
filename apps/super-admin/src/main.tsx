import { createElement } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App.js";

const rootElement = document.getElementById("root");
if (!rootElement) throw new Error("App root element is missing");

createRoot(rootElement).render(createElement(App));
