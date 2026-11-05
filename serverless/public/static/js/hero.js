
(function () {
    "use strict";
    var root = document.querySelector("[data-hero]");
    if (!root) { return; }
    var tabList = root.querySelector("[data-hero-tabs]");
    var tabs = Array.from(root.querySelectorAll("[data-hero-tab]"));
    var panels = Array.from(root.querySelectorAll("[data-hero-panel]"));
    var motion = window.matchMedia("(prefers-reduced-motion: reduce)");
    var activeAnimation = null;
    var selected = -1;

    function select(index, animate) {
        if (index === selected) { return; }
        if (activeAnimation) { activeAnimation.cancel(); activeAnimation = null; }
        selected = index;
        tabs.forEach(function (tab, i) {
            tab.setAttribute("aria-selected", String(i === index));
            tab.tabIndex = i === index ? 0 : -1;
            panels[i].hidden = i !== index;
        });
        if (animate && !motion.matches && typeof panels[index].animate === "function") {
            activeAnimation = panels[index].animate([
                { opacity: 0.55, transform: "translateY(8px)" },
                { opacity: 1, transform: "translateY(0)" }
            ], { duration: 220, easing: "cubic-bezier(0.23, 1, 0.32, 1)" });
        }
    }

    tabList.setAttribute("role", "tablist");
    tabList.setAttribute("aria-orientation", "vertical");
    tabs.forEach(function (tab, index) {
        tab.setAttribute("role", "tab");
        tab.setAttribute("aria-controls", panels[index].id);
        panels[index].setAttribute("role", "tabpanel");
        panels[index].setAttribute("aria-labelledby", tab.id);
        panels[index].tabIndex = 0;
        tab.addEventListener("click", function (event) {
            event.preventDefault();
            select(index, event.detail !== 0);
            if (event.detail > 0 && window.innerWidth <= 767) {
                panels[index].focus({ preventScroll: true });
                panels[index].scrollIntoView({ behavior: motion.matches ? "auto" : "smooth", block: "start" });
            }
        });
        tab.addEventListener("keydown", function (event) {
            var next = selected;
            if (event.key === "ArrowDown" || event.key === "ArrowRight") { next = (index + 1) % tabs.length; }
            else if (event.key === "ArrowUp" || event.key === "ArrowLeft") { next = (index + tabs.length - 1) % tabs.length; }
            else if (event.key === "Home") { next = 0; }
            else if (event.key === "End") { next = tabs.length - 1; }
            else if (event.key === " ") { event.preventDefault(); select(index, false); return; }
            else { return; }
            event.preventDefault();
            select(next, false);
            tabs[next].focus();
        });
    });
    select(0, false);
    root.classList.add("hero-enhanced");
    // Retain the real anchor behavior without JavaScript; enhance to a tabbed preview only here.
    if (motion.addEventListener) {
        motion.addEventListener("change", function () {
            if (motion.matches && activeAnimation) { activeAnimation.cancel(); activeAnimation = null; }
        });
    }

    var choices = root.querySelector("[data-demo-choices]");
    var answers = Array.from(root.querySelectorAll("[data-demo-answer]"));
    var feedback = root.querySelector("[data-demo-feedback]");
    var reset = root.querySelector("[data-demo-reset]");
    choices.disabled = false;
    reset.disabled = true;
    feedback.hidden = true;
    answers.forEach(function (answer) {
        answer.addEventListener("change", function () {
            if (!answer.checked) { return; }
            var correct = answer.value === "earned";
            feedback.hidden = false;
            feedback.dataset.correct = String(correct);
            feedback.textContent = (correct ? "Correct. " : "Not quite. ") +
                "Revenue is recognised when earned, even if cash arrives later. Accrual accounting separates recognition from the timing of cash receipts.";
            answers.forEach(function (option) { option.closest("label").classList.toggle("is-selected", option.checked); });
            reset.disabled = false;
        });
    });
    reset.addEventListener("click", function () {
        answers.forEach(function (answer) { answer.checked = false; answer.closest("label").classList.remove("is-selected"); });
        feedback.hidden = true;
        feedback.textContent = "";
        reset.disabled = true;
        answers[0].focus();
    });
})();

