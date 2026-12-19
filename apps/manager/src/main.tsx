import { createElement } from "react";
import { createRoot } from "react-dom/client";
import "./style.css";

const rootElement = document.getElementById("root");
if (!rootElement) throw new Error("App root element is missing");

if (window.location.pathname.replace(/\/+$/, "") === "/register") {
  void import("./pages/RegisterPage.js").then(({ RegisterPage }) => {
    createRoot(rootElement).render(createElement(RegisterPage));
  });
} else {
  void import("./App.js").then(({ App }) => {
    createRoot(rootElement).render(createElement(App));
  });
}
