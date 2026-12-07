// Per-page behavior for the static account pages. Selected by <body data-page="…">;
// no inline scripts, so the CSP can stay `script-src 'self'` + the Bootstrap CDN.
(function () {
  "use strict";
  const $ = (sel) => document.querySelector(sel);

  function show(kind, text) {
    const box = $("#message");
    box.className = `alert alert-${kind}`;
    box.textContent = text;
    box.hidden = false;
  }

  // A form (or a lone button) stays locked while its request is in flight and while a
  // rate-limit wait runs, so Enter or a second click cannot resend it. The page never
  // resends an auth or e-mail request by itself: only a deliberate click after the wait.
  const locked = new Set();
  function busy(target, on) {
    // A lone button is disabled itself (a <button> also has querySelectorAll, over its children).
    const els = target.tagName === "BUTTON" ? [target] : target.querySelectorAll("button, input");
    for (const el of els) el.disabled = on;
    if (on) locked.add(target);
    else locked.delete(target);
  }

  const waitText = (s) => (s > 5400 ? `about ${Math.ceil(s / 3600)} hours`
    : s > 90 ? `about ${Math.ceil(s / 60)} minutes` : `${s} second${s === 1 ? "" : "s"}`);
  // HTTP 429 (Neon Auth or Cloudflare): count the server's Retry-After down in the message
  // box with `target` disabled, then re-enable it.
  function rateLimited(target, seconds, hint = "") {
    let left = seconds;
    const tick = () => show("warning", `Too many attempts right now. Please wait ${waitText(left)}, then try again.${hint}`);
    busy(target, true);
    tick();
    const timer = setInterval(() => {
      left -= 1;
      if (left > 0) return tick();
      clearInterval(timer);
      busy(target, false);
      show("info", "You can try again now.");
    }, 1000);
  }

  const MESSAGES = {
    session_conflict: "You were signed out because your account was signed in on another device.",
    session_ended: "Your session has ended. Please log in again.",
    google: "Google sign-in was cancelled or failed. You can try again or use your email and password.",
    EMAIL_NOT_VERIFIED: "Please verify your email first. Check your inbox for the verification link.",
    email_not_verified: "Please verify your email first. Check your inbox for the verification link.",
    INVALID_EMAIL_OR_PASSWORD: "The email address or password is incorrect.",
    USER_ALREADY_EXISTS: "An account with this email already exists. Try logging in.",
    PASSWORD_TOO_SHORT: "Password is too short (at least 8 characters).",
    session_unavailable: "Login succeeded but your session could not be started. Please try again.",
    limiter_unavailable: "Sign-in is briefly unavailable. Please try again in a moment.",
    INVALID_PHONE_NUMBER: "Enter your 10-digit Indian mobile number.",
    INVALID_OTP: "That code is not correct. Check the SMS and try again.",
    OTP_EXPIRED: "That code has expired. Request a new one.",
    sms_unavailable: "We couldn't send the code right now. Please try again in a moment.",
  };
  const message = (code) => MESSAGES[code] || "Something went wrong. Please try again.";
  // Failures of a protected data call (psu-auth.js serviceError). Never a displacement message:
  // only the database's PSU01 means "signed in on another device".
  const loadError = (err) => (err && err.kind === "network"
    ? "We couldn't reach the server. Check your internet connection and reload the page."
    : "Something went wrong while loading your data. Please reload the page to try again.");
  const params = new URLSearchParams(window.location.search);

  // D35: a 10-digit Indian mobile (spaces/dashes allowed, optional +91 / 91) → E.164; anything else → null.
  function toE164(raw) {
    const d = String(raw || "").replace(/[\s-]/g, "");
    if (/^[6-9]\d{9}$/.test(d)) return `+91${d}`;
    if (/^\+?91[6-9]\d{9}$/.test(d)) return d.startsWith("+") ? d : `+${d}`;
    return null;
  }

  // Two-step phone form (fields: phone, code). Without a code: request one (counted per number by the
  // server; 429 → countdown). With a code: `verify(phone, code)`, then `done(result)`. Neon checks codes.
  function phoneOtpForm(form, { codeRow, sentText, verify, done }) {
    form.addEventListener("submit", async (e) => {
      e.preventDefault();
      if (locked.has(form)) return;
      const f = new FormData(form);
      const phone = toE164(f.get("phone"));
      const code = String(f.get("code") || "").trim();
      if (!phone) return show("warning", message("INVALID_PHONE_NUMBER"));
      if (code && !/^\d{6}$/.test(code)) return show("warning", "Enter the 6-digit code from the SMS.");
      busy(form, true);
      let r;
      try {
        r = code ? await verify(phone, code) : await PSU.sendPhoneOtp(phone);
      } catch {
        r = { ok: false, error: "network" };
      }
      busy(form, false);
      if (r.status === 429) return rateLimited(form, r.retryAfter);
      if (!r.ok) return show("danger", r.status >= 500 && !code ? message("sms_unavailable") : message(r.error));
      if (!code) {
        if (codeRow) codeRow.hidden = false;
        return show("info", sentText);
      }
      return done(r);
    });
  }

  // Show/hide for password fields (client meeting request): each field has a type="button" toggle, so it never
  // submits; submitting the form hides the password again. busy() disables the toggle with the rest of the form.
  function passwordToggles() {
    for (const btn of document.querySelectorAll("[data-toggle-password]")) {
      const input = document.getElementById(btn.dataset.togglePassword);
      const set = (visible) => {
        input.type = visible ? "text" : "password";
        btn.textContent = visible ? "Hide" : "Show";
        btn.setAttribute("aria-label", btn.getAttribute("aria-label").replace(/^(Show|Hide)/, visible ? "Hide" : "Show"));
      };
      btn.addEventListener("click", () => set(input.type === "password"));
      if (btn.form) btn.form.addEventListener("submit", () => set(false));
    }
  }

  // "Continue with Google" (login) and "Sign up with Google" (signup) are the same Neon Auth Google flow: Neon Auth
  // signs an existing Google user in and creates the account for a new one; both return to /accounts/google/done/.
  function googleButton() {
    $("#google").addEventListener("click", async () => {
      const r = await PSU.signInWithGoogle();
      if (!r.ok) show("danger", message("google"));
    });
  }

  const pages = {
    signup() {
      googleButton();
      const form = $("#signup-form");
      form.addEventListener("submit", async (e) => {
        e.preventDefault();
        if (locked.has(form)) return;
        const f = new FormData(form);
        if (!/^[A-Za-z0-9@.+_-]{1,150}$/.test(f.get("username"))) {
          return show("warning", "Username may contain letters, digits and @ . + - _ only (max 150).");
        }
        if (f.get("password1") !== f.get("password2")) return show("warning", "The two passwords do not match.");
        busy(form, true);
        let r;
        try {
          r = await PSU.signUp({ username: f.get("username"), email: f.get("email"), password: f.get("password1") });
        } catch {
          r = { ok: false, data: null };
        }
        busy(form, false);
        if (r.status === 429) return rateLimited(form, r.retryAfter);
        if (!r.ok) return show("danger", message(r.data && r.data.code));
        form.hidden = true;
        // Neon Auth answers an already-registered email with the same 200 (no account
        // enumeration, no duplicate identity), so this message must be true in both cases.
        show("success", "If this email is new, check your inbox for a verification link, then log in. " +
                        "Already have an account? Log in or reset your password.");
      });
    },

    login() {
      if (params.get("error")) show("warning", message(params.get("error")));
      const form = $("#login-form");
      form.addEventListener("submit", async (e) => {
        e.preventDefault();
        if (locked.has(form)) return;
        const f = new FormData(form);
        busy(form, true);
        const r = await PSU.signIn({ email: f.get("email"), password: f.get("password") });
        busy(form, false);
        if (r.ok) return window.location.assign(await PSU.homeAfterSignIn()); // owner -> /admin/, else /dashboard/
        if (r.status === 429) return rateLimited(form, r.retryAfter, " You can also continue with Google.");
        show("danger", message(r.error));
        if (/not_verified/i.test(r.error)) $("#resend").hidden = false;
      });
      const resend = $("#resend");
      resend.addEventListener("click", async () => {
        if (locked.has(resend)) return;
        const email = new FormData(form).get("email");
        busy(resend, true);
        let r;
        try {
          r = await PSU.resendVerification(email);
        } catch {
          r = { ok: false };
        }
        busy(resend, false);
        if (r.status === 429) return rateLimited(resend, r.retryAfter);
        // The neutral text hides whether the account exists, so it is only for a real 2xx.
        if (!r.ok) return show("danger", "We couldn't send the verification email right now. Please try again in a moment.");
        show("info", "If that account exists and is unverified, a new verification link has been sent.");
      });
      googleButton();
      const phoneForm = $("#phone-login-form");
      if (phoneForm) {
        phoneOtpForm(phoneForm, {
          codeRow: $("#phone-login-code"),
          // Neutral: the same text whether or not the number is linked (no account enumeration).
          sentText: "If this number is linked to an account, we sent a 6-digit code by SMS. Enter it below.",
          verify: (phoneNumber, code) => PSU.signInWithPhone({ phoneNumber, code }),
          done: () => window.location.assign("/dashboard/"),
        });
      }
    },

    "verify-email"() {
      if (params.get("error")) show("danger", "This verification link is invalid or has expired. Log in to request a new one.");
      else show("success", "Your email address is verified. You can now log in.");
    },

    async "google-done"() {
      const r = await PSU.completeGoogle();
      if (r.ok) return window.location.replace(await PSU.homeAfterSignIn());
      window.location.replace(`/accounts/login/?error=${r.error === "session_conflict" ? "session_conflict" : "google"}`);
    },

    // D63: required profile after sign-up (and for existing students with missing answers). The e-mail is shown
    // read-only from the sign-in identity; the server validates every field again and never accepts an e-mail.
    async "complete-profile"() {
      let p;
      try {
        p = await PSU.rpc("my_student_profile");
      } catch (err) {
        return show("danger", loadError(err));
      }
      if (!p) return; // rpc() is already leaving for the login page
      if (!p.required && !p.completedAt) return window.location.replace("/dashboard/"); // owners are never asked
      const form = $("#profile-form");
      const el = form.elements;
      el.fullName.value = p.fullName || "";
      el.email.value = p.email || "";
      el.mobile.value = p.mobile ? p.mobile.replace(/^\+91/, "") : "";
      el.qualification.value = p.qualification || "";
      el.referral.value = p.referralSource || "";
      el.pinCode.value = p.pinCode || "";
      form.hidden = false;
      const fields = { invalid_name: "fullName", invalid_mobile: "mobile", invalid_qualification: "qualification", invalid_referral: "referral",
        invalid_pin_code: "pinCode" };
      const text = {
        invalid_name: "Enter your full name (2–100 characters).",
        invalid_mobile: message("INVALID_PHONE_NUMBER"),
        invalid_qualification: "Choose your qualification.",
        invalid_referral: "Tell us how you heard about us.",
        invalid_pin_code: "Enter your six-digit PIN code (it cannot start with 0).",
      };
      const fail = (code) => {
        show("warning", text[code]);
        el[fields[code]].focus();
      };
      form.addEventListener("submit", async (e) => {
        e.preventDefault();
        if (locked.has(form)) return;
        const f = new FormData(form); // read before busy(): disabled fields drop out of FormData
        const name = String(f.get("fullName") || "").trim().replace(/\s+/g, " ");
        const mobile = toE164(f.get("mobile"));
        const qualification = f.get("qualification") || "";
        const referral = f.get("referral") || "";
        const pin = String(f.get("pinCode") || "").replace(/\s/g, ""); // kept as text: a PIN is never a number
        if (name.length < 2 || name.length > 100 || !/\p{L}/u.test(name)) return fail("invalid_name");
        if (!mobile) return fail("invalid_mobile");
        if (!qualification) return fail("invalid_qualification");
        if (!referral) return fail("invalid_referral");
        if (!/^[1-9][0-9]{5}$/.test(pin)) return fail("invalid_pin_code");
        busy(form, true);
        let result;
        try {
          result = await PSU.rpc("complete_my_profile",
            { p_full_name: name, p_mobile: mobile, p_qualification: qualification, p_referral: referral, p_pin_code: pin });
        } catch (err) {
          busy(form, false);
          return show("danger", loadError(err));
        }
        busy(form, false);
        if (result === "ok") return window.location.replace("/dashboard/");
        if (fields[result]) return fail(result);
        if (result != null) show("danger", message()); // null/undefined: rpc() is already leaving the page
      });
    },

    "password-reset"() {
      const form = $("#reset-form");
      form.addEventListener("submit", async (e) => {
        e.preventDefault();
        if (locked.has(form)) return;
        // Read before busy(): browsers drop disabled fields from FormData.
        const email = String(new FormData(form).get("email") || "").trim();
        if (!/^[^\s@]+@[^\s@]+$/.test(email)) return show("warning", "Please enter a valid email address.");
        busy(form, true);
        let r;
        try {
          r = await PSU.requestPasswordReset(email);
        } catch {
          r = { ok: false };
        }
        busy(form, false);
        if (r.status === 429) return rateLimited(form, r.retryAfter);
        // Neon answers 200 whether or not the account exists, so a failure here never
        // reveals account existence; only a real 2xx earns the neutral confirmation.
        if (!r.ok) return show("danger", "We couldn't send the reset email right now. Please try again in a moment.");
        form.hidden = true;
        show("success", "If an account exists for that email, a password reset link has been sent.");
      });
    },

    "password-reset-key"() {
      const token = params.get("token");
      history.replaceState(null, "", window.location.pathname); // keep the token out of history
      const form = $("#set-password-form");
      if (!token || params.get("error")) {
        form.hidden = true;
        return show("danger", "This password reset link is invalid or has expired. Please request a new one.");
      }
      form.addEventListener("submit", async (e) => {
        e.preventDefault();
        if (locked.has(form)) return;
        const f = new FormData(form);
        if (f.get("password1") !== f.get("password2")) return show("warning", "The two passwords do not match.");
        busy(form, true);
        const r = await PSU.resetPassword(token, f.get("password1"));
        busy(form, false);
        if (r.status === 429) return rateLimited(form, r.retryAfter);
        if (!r.ok) return show("danger", message(r.data && r.data.code));
        form.hidden = true;
        show("success", "Your password has been changed. You can now log in.");
      });
    },

    async dashboard() {
      // D63: a student with missing profile answers completes them first (existing sessions included).
      if (await PSU.profileRequired()) return window.location.replace("/accounts/complete-profile/");
      let rows;
      try {
        rows = await PSU.rpc("my_profile");
      } catch (err) {
        return show("danger", loadError(err));
      }
      if (!rows) return;
      const p = rows[0] || {};
      $("#who").textContent = p.username || "(no username yet)";
      if (p.username) $("#welcome-name").textContent = `, ${p.username}`;
      $("#email").textContent = p.email || "";
      $("#content").hidden = false;
      renderMyCourses($("#my-courses")); // REQ-DASH-02; a failure here never hides the profile
      renderMyMocks($("#my-mocks")); // REQ-DASH-03
      // D38-3: the optional About-you and feedback forms are offered only once collection is activated
      // (client-approved privacy wording live); until then they stay hidden and the database refuses them.
      if ((window.PSU_CONFIG || {}).analyticsCollection === true) {
        for (const panel of document.querySelectorAll("[data-d38-collect]")) panel.hidden = false;
        aboutForm($("#about-form"), $("#about-status"));          // D38-10 optional demographics
        feedbackForm($("#feedback-form"), $("#feedback-status")); // D38-9
      }
      // Duplicate/invalid signup username → the account works; the student picks another.
      const form = $("#username-form");
      form.hidden = Boolean(p.username);
      form.addEventListener("submit", async (e) => {
        e.preventDefault();
        const name = new FormData(form).get("username");
        busy(form, true);
        let result;
        try {
          result = await PSU.rpc("set_username", { p_username: name });
        } catch (err) {
          busy(form, false);
          return show("danger", loadError(err));
        }
        busy(form, false);
        const text = {
          ok: "Username saved.",
          taken: "That username is already taken. Please try another.",
          invalid: "Username may contain letters, digits and @ . + - _ only (max 150).",
          already_set: "Your username is already set.",
        }[result] || "Could not save the username. Please try again.";
        show(result === "ok" ? "success" : "warning", text);
        if (result === "ok" || result === "already_set") {
          form.hidden = true;
          if (result === "ok") {
            $("#who").textContent = name;
            $("#welcome-name").textContent = `, ${name}`;
          }
        }
      });
      $("#signout").addEventListener("click", async () => {
        await PSU.signOut();
        window.location.assign("/accounts/login/");
      });
      const linkForm = $("#phone-link-form");
      if (linkForm) {
        phoneOtpForm(linkForm, {
          codeRow: $("#phone-link-code"),
          sentText: "We sent a 6-digit code by SMS to this number. Enter it below to link it.",
          verify: (phoneNumber, code) => PSU.linkPhone({ phoneNumber, code }),
          done: () => {
            linkForm.hidden = true;
            show("success", "Phone number verified and linked. You can now also log in with it.");
          },
        });
      }
    },
  };

  // Study Materials: published metadata from /api/catalog (never keys or drafts), grouped
  // subject → chapter; every PDF open is authorized by the Worker + database for the
  // CURRENT session.
  // Chapter-wise MCQ e-books (RC6.2), Study Material, Summary and Mind Map are the chapter resources; Other is
  // listed only when present. Interactive practice is linked per chapter (REQ-COURSE-05).
  // D71: [kind, label, plural used in "Not published yet: …"].
  const STUDY_KINDS = [["MCQ_PDF", "Question set", "question sets"], ["STUDY_PDF", "Study material", "study material"], ["SUMMARY_PDF", "Summary", "summaries"], ["MIND_MAP_PDF", "Mind map", "mind maps"]];
  const EXTRA_KINDS = [["OTHER_PDF", "Other"]];
  const el = (tag, cls, text) => {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text !== undefined) n.textContent = text;
    return n;
  };

  // Ids of published documents the CURRENT session may open (server-decided), or null.
  async function readableIds() {
    let signedIn = false;
    try { signedIn = Boolean(localStorage.getItem("psu.session")); } catch { /* storage blocked */ }
    if (!signedIn) return null;
    try {
      const res = await PSU.apiFetch("/api/assets/readable");
      if (!res || !res.ok) return null; // null res: the page is leaving for the login page
      const ids = await res.json();
      return Array.isArray(ids) ? new Set(ids) : null;
    } catch {
      return null; // labels fall back to "Read on Website"; the reader still asks the server
    }
  }

  // D38-10: optional self-reported answers (Data API RPCs on the student's own profile; blank = not answered).
  async function aboutForm(form, status) {
    if (!form) return;
    const fill = (d) => {
      form.elements.age.value = (d && d.ageBracket) || "";
      form.elements.employment.value = (d && d.employmentStatus) || "";
      form.elements.exam.value = (d && d.examInterest) || "";
    };
    try { fill(await PSU.rpc("my_demographics")); } catch { /* the form still works */ }
    form.addEventListener("submit", async (e) => {
      e.preventDefault();
      status.className = "small mt-2 mb-0";
      try {
        fill(await PSU.rpc("set_my_demographics", { p_age: form.elements.age.value || null,
          p_employment: form.elements.employment.value || null, p_exam: form.elements.exam.value.trim() || null }));
        status.textContent = "Saved. Thank you.";
        status.classList.add("text-success");
      } catch (err) {
        status.textContent = err && err.code === "23514" ? "Please check the answers (at most 60 characters for the exam)." : loadError(err);
        status.classList.add("text-danger");
      }
    });
  }

  // D38-9: signed-in feedback; the server limits it to 5 per hour and 20 per day.
  function feedbackForm(form, status) {
    if (!form) return;
    form.addEventListener("submit", async (e) => {
      e.preventDefault();
      const message = form.elements.message.value.trim();
      status.className = "small mt-2 mb-0";
      if (!message) {
        status.textContent = "Please write a message.";
        status.classList.add("text-danger");
        return;
      }
      try {
        await PSU.rpc("submit_feedback", { p_category: form.elements.category.value, p_message: message });
        form.reset();
        status.textContent = "Thank you — your feedback has been sent to the Finance PSU Guide team.";
        status.classList.add("text-success");
      } catch (err) {
        status.textContent = err && err.code === "PSU29" ? "You have sent several messages recently. Please try again later."
          : err && err.code === "23514" ? "Please keep the message under 2000 characters." : loadError(err);
        status.classList.add("text-danger");
      }
    });
  }

  // REQ-DASH-02: only courses the student holds (server-decided by public.my_courses, which
  // checks the current session), each linking to that course's material in the library.
  async function renderMyCourses(root) {
    let courses;
    try {
      courses = await PSU.rpc("my_courses");
    } catch (err) {
      return root.append(el("p", "text-danger mb-0", loadError(err)));
    }
    if (!courses) return; // null: the page is leaving for the login page
    if (!Array.isArray(courses) || !courses.length) {
      return root.append(el("p", "empty-state mb-0", "You have no courses yet. Courses you have access to appear here."));
    }
    const list = el("ul", "list-group");
    for (const c of courses) {
      const li = el("li", "list-group-item d-flex justify-content-between align-items-center gap-2 flex-wrap");
      const info = el("div");
      info.append(el("div", "fw-semibold", c.title));
      const n = Array.isArray(c.assetIds) ? c.assetIds.length : 0;
      const until = c.expiresAt
        ? `Access until ${new Date(c.expiresAt).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" })}`
        : "";
      info.append(el("div", "small text-body-secondary",
        [c.examTag, `${n} ${n === 1 ? "material" : "materials"}`, until].filter(Boolean).join(" · ")));
      const go = el("a", "btn btn-primary btn-sm", "Continue Learning");
      go.href = `/library/?course=${encodeURIComponent(c.id)}`;
      li.append(info, go);
      list.append(li);
    }
    root.append(list);
  }

  // REQ-DASH-03: only mock tests the student may take (server-decided by public.my_mock_tests).
  async function renderMyMocks(root) {
    let mocks;
    try {
      mocks = await PSU.rpc("my_mock_tests");
    } catch (err) {
      return root.append(el("p", "text-danger mb-0", loadError(err)));
    }
    if (!mocks) return;
    if (!Array.isArray(mocks) || !mocks.length) {
      return root.append(el("p", "empty-state mb-0", "You have no mock tests yet. Tests included in your courses or bought separately appear here."));
    }
    const list = el("ul", "list-group mb-2");
    for (const m of mocks) {
      const li = el("li", "list-group-item d-flex justify-content-between align-items-center gap-2 flex-wrap");
      li.append(el("span", "fw-semibold", m.title));
      const go = el("a", "btn btn-sm " + (m.runningAttemptId ? "btn-primary" : "btn-outline-primary"), m.runningAttemptId ? "Resume" : "Open");
      go.href = m.runningAttemptId ? `/mock-tests/attempt/?id=${encodeURIComponent(m.runningAttemptId)}` : `/mock-tests/detail/?id=${encodeURIComponent(m.id)}`;
      li.append(go);
      list.append(li);
    }
    const all = el("a", "small", "All my mock tests");
    all.href = "/my/mock-tests/";
    root.append(list, all);
  }

  const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  // ?course=<id> narrows the library to one of the student's courses (display only; every
  // open is still authorized server-side). Unknown, foreign or signed-out → everything.
  async function courseFilter() {
    const id = params.get("course");
    if (!id || !UUID_RE.test(id)) return null;
    let signedIn = false;
    try { signedIn = Boolean(localStorage.getItem("psu.session")); } catch { /* storage blocked */ }
    if (!signedIn) return { missing: true };
    try {
      const courses = await PSU.rpc("my_courses");
      const c = Array.isArray(courses) && courses.find((x) => x.id === id);
      return c ? { title: c.title, ids: new Set(c.assetIds || []) } : { missing: true };
    } catch {
      return { missing: true };
    }
  }

  // D71: "Topic 4 — Auditing" reads as "Topic 4 (Auditing)", so two topics that share a number stay distinct.
  function topicLabel(title) {
    const m = /^(Topic\s+\d+)\s+[—–-]\s+(.+)$/.exec(String(title || ""));
    return m ? `${m[1]} (${m[2].replace(/\s+[—–-]\s+/g, ": ")})` : String(title || "");
  }

  // Opening goes to the in-page reader (/library/read/): one authorized GET, rendered from
  // memory by PDF.js, no download control (D11.4). `readable` is the set of ids the
  // server says this student may open, or null when unknown (signed out, or not loaded):
  // then every item links to the reader, which asks the server anyway.
  // D86: Free / ₹ badges and Buy links. Display only: the reader and checkout ask the server, which alone decides
  // access and the amount. /api/prices lists on-sale prices of visible items and the Free subjects, chapters and tests.
  let PRICE = new Map();   // item id → { id (price id), pricePaise, validityDays, title }
  let FREE = new Set();    // Free subject / chapter / mock-test ids
  async function loadPrices() {
    try {
      const res = await fetch("/api/prices", { headers: { accept: "application/json" } });
      const out = res.ok ? await res.json() : null;
      PRICE = new Map((Array.isArray(out?.prices) ? out.prices : []).map((p) => [p.targetId, p]));
      FREE = new Set((Array.isArray(out?.free) ? out.free : []).map((f) => f.id));
    } catch { /* no badges; access is unchanged */ }
  }
  const rupees = (paise) => `₹${(paise / 100).toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;
  // D88: the price that locks a document: its own, else its chapter's, else its subject's (the server applies the same rule).
  const priceOf = (asset) => PRICE.get(asset.id) || PRICE.get(asset.chapterId) || PRICE.get(asset.subjectId);
  // D88: the owner opens everything; their pages say what students see instead (psu-auth.js marker, display only).
  const isOwnerView = () => {
    try { const s = localStorage.getItem("psu.session"); return Boolean(s) && localStorage.getItem("psu.owner") === s; } catch { return false; }
  };
  // D90: every Buy names what it buys: the whole subject, the whole chapter, or this one file.
  const BUY_TEXT = { subject: "Buy full subject", chapter: "Buy full chapter", file: "Buy this file", paper: "Buy this paper" };   // D92: a Previous Paper says paper
  const plural = (n, one) => `${n} ${one}${n === 1 ? "" : "s"}`;
  const ownerNote = (text) => el("span", "owner-preview-badge", text);
  function buyLink(price, scope, label) {
    const text = `${BUY_TEXT[scope]} · ${rupees(price.pricePaise)}`;
    const a = el("a", "btn btn-gold btn-sm lib-buy", text);
    a.href = `/buy/?price=${encodeURIComponent(price.id)}`;
    a.setAttribute("aria-label", `${text}: ${label}`);   // visible text first (WCAG 2.5.3)
    return a;
  }
  /** A subject's or chapter's purchase block: Free, or what the price includes with an explicit Buy; null when the
   *  owner set neither or the student can already open everything in it (bought, or through a bundle). */
  function itemTag(id, label, items = [], readable = null, scope = "chapter") {
    if (FREE.has(id)) return items.every(isFree) ? el("span", "badge item-free", "Free") : null;   // D92: never Free over a price
    const p = PRICE.get(id);
    const owner = isOwnerView();
    if (!p || (!owner && readable && items.length && items.every((a) => readable.has(a.id)))) return null;
    const chapters = new Set(items.map((a) => a.chapterId)).size;
    const text = el("span", "lib-offer-text");
    text.append(el("strong", "", scope === "subject" ? `Complete subject: ${label}` : `Chapter: ${label}`),
      el("span", "lib-offer-inc", scope === "subject" ? `Includes all ${plural(chapters, "chapter")} (${plural(items.length, "document")})`
        : `Includes all ${plural(items.length, "file")} in this chapter`));
    const box = el("div", `lib-offer lib-offer-${scope}`);
    box.append(text, owner ? ownerNote(`Owner preview · Students see: ${BUY_TEXT[scope]} ${rupees(p.pricePaise)}`) : buyLink(p, scope, label));
    return box;
  }
  // D92 (as 0038 cms_item_covered): a price beats a Free tier; a Free chapter frees only when neither the file nor the chapter is
  // priced; a Free subject only when nothing in the file's chain is priced.
  const isFree = (asset) => ((asset.accessPolicy === "public" || asset.accessPolicy === "authenticated-free") && !priceOf(asset))
    || (FREE.has(asset.chapterId) && !PRICE.has(asset.id) && !PRICE.has(asset.chapterId))
    || (FREE.has(asset.subjectId) && !priceOf(asset));

  const isLocked = (asset, readable) => (readable ? !readable.has(asset.id) : Boolean(priceOf(asset) && !isFree(asset)));
  function readAction(asset, label, readable) {
    const price = priceOf(asset);
    const own = PRICE.get(asset.id);
    const scope = asset.kind === "PAPER_PDF" ? "paper" : "file";
    // D90: a file locked by its chapter's or subject's price names that scope and has no Buy of its own: the explicit
    // "Buy full chapter / subject" sits on that header, so a file row never sells more than the file.
    const lockText = own ? `Locked · ${rupees(own.pricePaise)}` : `Locked · in this ${PRICE.get(asset.chapterId) ? "chapter" : "subject"}`;
    // Locked: the server says this student cannot open it; or, signed out, it (or its chapter or subject) has a price.
    if (isLocked(asset, readable)) {
      const locked = el("span", "badge text-bg-light lib-lock", price ? lockText : "Course access required");
      locked.dataset.assetId = asset.id;
      locked.title = label;
      if (!own) return locked;
      const box = el("span", "item-price");
      box.append(locked, buyLink(own, scope, label));
      return box;
    }
    const link = el("a", "btn btn-outline-primary", "Read on Website");
    link.href = `/library/read/?id=${encodeURIComponent(asset.id)}`;
    link.dataset.assetId = asset.id;
    link.setAttribute("aria-label", `Read on Website: ${label}`);
    if (price && !isFree(asset) && isOwnerView()) {
      const box = el("span", "item-price");
      box.append(ownerNote(`Owner preview · Students see: ${own ? `${BUY_TEXT[scope]} · ${rupees(own.pricePaise)}` : lockText}`), link);
      return box;
    }
    if (!isFree(asset)) return link;
    const box = el("span", "item-price");
    box.append(el("span", "badge item-free", "Free"), link);
    return box;
  }

  // D90: published practice questions per chapter from the public course outlines (/api/courses). A chapter in no
  // published course has no public count, so it shows no Practice MCQs (fail closed; Admin says the same).
  let PRACTICE = new Map();
  const practiceCount = (chapterId) => PRACTICE.get(chapterId) || 0;
  function practiceLink(chapterId, label) {
    const a = el("a", "btn btn-outline-secondary", "Practice MCQs");
    a.href = `/library/practice/?chapter=${encodeURIComponent(chapterId)}`;
    a.setAttribute("aria-label", `Practice MCQs: ${label}`);
    return a;
  }

  // D77 (client, 2026-11-30): inside a Study Material chapter, (a) Summary Notes, (b) MCQs, (c) Mind Maps, in that order and
  // labelled; (b) holds the chapter's MCQ PDFs and its interactive Practice MCQs link. Study material / notes PDFs sit with
  // the summary notes; anything else follows as "Other". A group is shown only when it has something.
  const STUDY_GROUPS = [["(a) Summary Notes", ["SUMMARY_PDF", "STUDY_PDF"]], ["(b) MCQs", ["MCQ_PDF"]], ["(c) Mind Maps", ["MIND_MAP_PDF"]], ["Other", ["OTHER_PDF"]]];
  // A Model Question Sets folder subject (see MQS_SUBJECT / MQS_EXAM_RE below) keeps its compact topic rows.
  function isModelSetSubject(title) { return title === "Model Question Sets" || /^Model Question Sets\s+[—–-]\s+.+$/.test(title || ""); }
  // D90: one document per full-width row (title and type on the left, one action on the right); (b) is shown only when
  // the chapter has an MCQ PDF or at least one published practice question.
  const KIND_LABEL = Object.fromEntries([...STUDY_KINDS, ...EXTRA_KINDS].map(([k, one]) => [k, one]));
  function docRow(title, meta, action) {
    const li = el("li", "lib-doc");
    const text = el("span", "lib-doc-text");
    text.append(el("span", "lib-doc-title", title), el("span", "lib-doc-meta", meta));
    const act = el("span", "lib-doc-action");
    act.append(action);
    li.append(text, act);
    return li;
  }
  function studyGroups(items, chapterId, label, readable) {
    const box = el("div", "lib-groups");
    const practice = chapterId ? practiceCount(chapterId) : 0;
    for (const [name, kinds] of STUDY_GROUPS) {
      const docs = kinds.flatMap((k) => items.filter((a) => a.kind === k));
      const short = name.replace(/^\(.\)\s*/, "");
      const withPractice = name === "(b) MCQs" && practice > 0;
      if (!docs.length && !withPractice) continue;
      const group = el("div", "lib-group");
      group.dataset.group = short.toLowerCase().replace(/\s+/g, "-");
      const rows = el("ul", "lib-docs");
      rows.setAttribute("aria-label", `${short}: ${label}`);
      for (const a of docs) rows.append(docRow(a.title || short, `${KIND_LABEL[a.kind] || "Document"} · PDF`, readAction(a, `${a.title || short}: ${label}`, readable)));
      if (withPractice) rows.append(docRow("Interactive practice", `${plural(practice, "question")} with instant feedback`, practiceLink(chapterId, label)));
      group.append(el("span", "lib-group-label", name), rows);
      box.append(group);
    }
    return box;
  }

  // `outline`: a course's subjects → chapters (owner order) from /api/courses when the library is
  // opened for one course; otherwise chapters are grouped from the published material itself.
  // D71: each subject lists what can be read now, one row per topic; whatever is not published yet is folded into
  // one line per subject instead of a "Coming soon" row under every topic.
  function renderLibrary(root, assets, readable, outline = null) {
    const kinds = [...STUDY_KINDS, ...EXTRA_KINDS].map(([k]) => k);
    const labelOf = Object.fromEntries([...STUDY_KINDS, ...EXTRA_KINDS]);
    const subjects = new Map();   // subject title → Map(chapterId → { chapter, items })
    const chapterOf = (subject, id, chapter) => {
      if (!subjects.has(subject)) subjects.set(subject, new Map());
      const chapters = subjects.get(subject);
      if (!chapters.has(id)) chapters.set(id, { chapter, items: [] });
      return chapters.get(id);
    };
    const known = new Map();
    const subjectIdOf = new Map();   // D86: subject title → id, for its Free / ₹ tag
    if (outline) {
      for (const sub of outline.subjects || []) {
        subjectIdOf.set(sub.title, sub.id);
        for (const ch of sub.chapters || []) known.set(ch.id, chapterOf(sub.title, ch.id, ch.title));
      }
    }
    // D88: /library/ is Study Material only; Model Question Sets folders live on /model-question-sets/.
    const inLibrary = (a) => kinds.includes(a.kind) && (outline || !isModelSetSubject(a.subjectTitle));
    for (const a of assets.filter(inLibrary)) {
      let entry = known.get(a.chapterId);
      if (!entry) {
        if (outline) continue;  // not part of this course's outline
        entry = chapterOf(a.subjectTitle, a.chapterId, a.chapterTitle);
        known.set(a.chapterId, entry);
        if (a.subjectId) subjectIdOf.set(a.subjectTitle, a.subjectId);
      }
      entry.items.push(a);
    }
    if (!subjects.size) {
      const s = el("section", "lib-subject");
      s.append(el("h2", "", "Subject-wise material"), el("p", "mb-0", "Subject-wise study material, summaries and mind maps are coming soon."));
      root.append(s);
    }
    for (const [subject, chapters] of subjects) {
      const s = el("section", "lib-subject");
      s.append(el("h2", "", subject));
      const docs = [...chapters.values()].flatMap((c) => c.items);
      const ready = [...chapters].filter(([, c]) => c.items.length);
      // REQ-COURSE-05 / D90: a chapter with no document is listed only to carry its practice, so only with questions.
      const waiting = [...chapters].filter(([id, c]) => !c.items.length && practiceCount(id) > 0);
      // D90: what is here, and whether this visitor can open it (Free / Unlocked / Paid / Partly paid).
      const sid = subjectIdOf.get(subject);
      const priced = docs.filter((a) => priceOf(a) && !isFree(a)).length;
      const locked = isOwnerView() ? priced : docs.filter((a) => isLocked(a, readable)).length;
      const status = FREE.has(sid) && !priced ? "Free" : !priced && !locked ? "" : !locked ? "Unlocked" : locked === docs.length ? "Paid" : "Partly paid";
      if (ready.length) s.append(el("p", "lib-count", [plural(ready.length, "chapter"), plural(docs.length, "document"), status].filter(Boolean).join(" · ")));
      const tag = itemTag(sid, subject, docs, readable, "subject");
      if (tag) s.append(tag);
      const list = el("ul", "lib-items");
      list.setAttribute("aria-label", subject);
      for (const [chapterId, { chapter, items }] of ready) {
        const label = topicLabel(chapter);
        const li = el("li", "lib-item");
        li.dataset.chapterId = chapterId;
        const practice = chapterId && chapterId !== "null";
        const chTag = practice ? itemTag(chapterId, label, items, readable, "chapter") : null;
        if (!isModelSetSubject(subject)) {
          li.append(el("span", "lib-item-title", label), ...(chTag ? [chTag] : []), studyGroups(items, practice ? chapterId : null, label, readable));
          list.append(li);
          continue;
        }
        const actions = el("div", "lib-item-actions");
        // One document: its button alone. Several for one topic: each button sits beside its document's title.
        for (const a of items) {
          const action = readAction(a, a.kind === "MCQ_PDF" ? label : `${labelOf[a.kind]}: ${label}`, readable);
          if (items.length === 1) { actions.append(action); continue; }
          const pair = el("span", "lib-read");
          pair.append(el("span", "lib-read-kind", a.title || labelOf[a.kind]), action);
          actions.append(pair);
        }
        if (practice && practiceCount(chapterId) > 0) actions.append(practiceLink(chapterId, label));
        li.append(el("span", "lib-item-title", label), actions);
        list.append(li);
      }
      if (ready.length) s.append(list);
      // D90 (amends D71): the fold lists only real upcoming chapters (practice now, documents later); with none, no heading.
      if (waiting.length) {
        const soon = el("details", "lib-soon");
        soon.append(el("summary", "", `Coming soon for ${subject}`));
        // REQ-COURSE-05: a topic with no document yet keeps its practice link; the fold starts open when it is all there is.
        const rows = el("ul", "lib-waiting");
        for (const [chapterId, c] of waiting) {
          const label = topicLabel(c.chapter);
          const li = el("li");
          li.dataset.chapterId = chapterId;
          li.append(el("span", "", label), practiceLink(chapterId, label));
          rows.append(li);
        }
        soon.append(el("p", "", "Topics still being prepared:"), rows);
        soon.open = !ready.length;
        s.append(soon);
      }
      root.append(s);
    }
    const later = [];
    for (const [kind, title, id] of [
      ["PAPER_PDF", "Previous papers", "previous-papers"],
      ["MODEL_PDF", "Model questions", "model-questions"],
    ]) {
      const found = assets.filter((a) => a.kind === kind);
      if (!found.length) { if (kind !== "MODEL_PDF") later.push([title, id]); continue; }   // D71: "Model questions" read as the Model Question Sets
      const s = el("section", "lib-subject");
      s.id = id;   // D48: /library/#previous-papers
      s.append(el("h2", "", title));
      // D85 (0034): papers list under their Subject folders in the owner's order; one folder (or none, before 0034) draws as before.
      const folders = new Map();
      for (const a of [...found].sort((x, y) => (x.paper?.subjectOrder ?? 0) - (y.paper?.subjectOrder ?? 0)
        || (x.paper?.subjectTitle || "").localeCompare(y.paper?.subjectTitle || ""))) {
        const key = a.paper?.subjectId || "";
        if (!folders.has(key)) folders.set(key, { title: a.paper?.subjectTitle || "", items: [] });
        folders.get(key).items.push(a);
      }
      for (const folder of folders.values()) {
        const list = el("ul", "lib-items");
        for (const a of folder.items) {
          const p = a.paper;
          const name = p ? [p.company, p.roleOrExam, p.year].filter(Boolean).join(" · ") : a.examTag || a.subjectTitle || "";
          const label = name ? `${name}: ${a.title}` : a.title;
          const li = el("li", "lib-item");
          const actions = el("div", "lib-item-actions");
          actions.append(readAction(a, label, readable));
          li.append(el("span", "lib-item-title", label), actions);
          list.append(li);
        }
        if (folders.size === 1) { s.append(list); continue; }
        // The h3 sits just before its group so the list search keeps it with its papers (ux.js headingBefore).
        const group = el("section", "lib-subject lib-paper-subject");
        group.append(list);
        s.append(el("h3", "", folder.title || "General"), group);
      }
      root.append(s);
    }
    if (later.length) {
      const s = el("section", "lib-later");
      s.append(el("h2", "", "Also coming"));
      const ul = el("ul");
      for (const [title, id] of later) { const li = el("li", "", `${title}: not published yet.`); li.id = id; ul.append(li); }
      s.append(ul);
      root.append(s);
    }
  }

  // D50-3: the public catalogue paints this tab's last copy first, then the server's answer if it differs. The
  // session-specific `readable` set is always asked of the server and is never stored.
  async function fetchCatalog() {
    const res = await fetch("/api/catalog", { credentials: "same-origin", cache: "no-store" });
    if (!res.ok) throw Object.assign(new Error(`HTTP_${res.status}`), { kind: "server" });
    const assets = await res.json();
    return Array.isArray(assets) ? assets : [];
  }
  async function catalogPage(draw) {
    try {
      if (window.PSUUX) await window.PSUUX.swr("/api/catalog", fetchCatalog, draw);
      else await draw(await fetchCatalog(), false);
      return true;
    } catch (err) {
      show("danger", loadError(err.kind ? err : { kind: "network" }));
      return false;
    }
  }
  const cardTitle = (n) => n.querySelector(".card-title")?.textContent || n.textContent;

  pages.library = async function library() {
    const root = $("#library");
    if (!await catalogPage((assets, again) => drawLibrary(root, assets, again))) return;
    // The sections are drawn after load, so the browser could not scroll to a #section link by itself.
    const hash = window.location.hash || "";
    const target = hash.length > 1 ? document.getElementById(hash.slice(1)) : null;
    if (target) target.scrollIntoView();
  };

  // A redraw builds off screen and swaps at the end, so the list never empties during its server reads, and it clears
  // what the earlier draw said. A first draw has only the skeleton to replace.
  let firstTitle;
  function drawTarget(root, again) {
    const title = $("#page-title");
    if (!again) {
      firstTitle = title?.textContent;
      return root;
    }
    $("#message").hidden = true;
    if (title) title.textContent = firstTitle;
    return document.createDocumentFragment();
  }
  const swapIn = (root, target, again) => { if (again) root.replaceChildren(target); };

  async function drawLibrary(root, catalog, again) {
    const target = drawTarget(root, again);
    let assets = catalog;
    const filter = await courseFilter();
    let outline = null;
    let courses = [];
    try {
      const res = await fetch("/api/courses", { credentials: "same-origin" });
      const list = res.ok ? (await res.json()).courses : [];
      if (Array.isArray(list)) courses = list;
    } catch { /* no practice links; the outline (ordering only) falls back to grouping by material */ }
    PRACTICE = new Map(courses.flatMap((c) => (c.subjects || []).flatMap((s) => (s.chapters || []).map((ch) => [ch.id, ch.practiceQuestions || 0]))));
    if (filter && filter.missing) {
      show("info", "That course is not in your courses, so all materials are shown.");
    } else if (filter) {
      assets = assets.filter((a) => filter.ids.has(a.id));
      outline = courses.find((c) => c.id === params.get("course")) || null;
      const bar = el("p", "mb-3");
      const all = el("a", "ms-2", "Show all materials");
      all.href = "/library/";
      bar.append(el("strong", "", `Course: ${filter.title}`), all);
      target.append(bar);
    }
    await loadPrices();
    renderLibrary(target, assets, await readableIds(), outline);
    swapIn(root, target, again);
    window.PSUUX?.listFilter(root, { items: ".lib-item", groups: ["section.lib-subject"],
      label: "Search study materials", titleOf: (n) => [...n.querySelectorAll(".lib-item-title, .lib-doc-title")].map((x) => x.textContent).join(" ") || n.textContent });
  }

  // Model Question Sets (D41, D42): an exam-based module, separate from Mock Tests and Previous Papers.
  //   /model-question-sets/                    → one folder per examination
  //   /courses/aai-junior-executive/model-question-sets/  → the AAI Junior Executive sets (D41)
  //   /model-question-sets/?subject=<id>       → a later examination's sets
  // A folder is a CMS subject titled "Model Question Sets" (the AAI sets, D41) or "Model Question Sets — <Exam>"
  // (a later exam the owner creates in the CMS); it appears once it has a published MCQ_PDF. Lists show the
  // published question sets in catalogue (owner chapter) order. Chapter titles are "Topic N — Title"; a topic with
  // no published set is named as not yet available, never linked. Opening uses the same reader and server-side
  // authorization as Study Materials.
  const MQS_SUBJECT = "Model Question Sets";
  // F2 (2026-10-22): the separator may be typed as an em dash, en dash or hyphen, always with spaces around it.
  const MQS_EXAM_RE = /^Model Question Sets\s+[—–-]\s+(.+)$/;
  const MQS_AAI = { exam: "AAI Junior Executive", href: "/courses/aai-junior-executive/model-question-sets/" };

  // Live chapter titles of one subject from the public course outline (D45: the topic range runs to the subject's
  // highest live topic, so a topic whose set is still a draft keeps its place). Archived chapters are not listed
  // there. Any failure → [] and the range falls back to the published sets.
  async function subjectChapterTitles(subjectId) {
    if (!subjectId) return [];
    try {
      const res = await fetch("/api/courses", { credentials: "same-origin" });
      if (!res.ok) return [];
      const data = await res.json();
      for (const course of (data && data.courses) || []) {
        for (const s of course.subjects || []) {
          if (s.id === subjectId) return (s.chapters || []).map((c) => c.title);
        }
      }
    } catch { /* outline unavailable: published sets alone set the range */ }
    return [];
  }

  // D45 (owner correction, 2026-10-16): one card per topic from Topic 1 to the highest topic, in numeric order
  // (a topic with several sets keeps their catalogue order, e.g. Topic 4 Auditing then Overheads). A topic with no
  // published set is a disabled "Not yet available" card in its place, never a link; it disappears by itself once
  // the topic's set is published. Sets without a "Topic N — …" chapter follow, in catalogue order.
  // D79-4: the position (1, 2, 3 …) of a Model Question Sets card, in its corner; the card's own content is unchanged.
  // Hidden from screen readers, which already announce "item n of N" for the list.
  function cardNumber(n) {
    const badge = el("span", "card-num", String(n));
    badge.setAttribute("aria-hidden", "true");
    return badge;
  }

  function renderModelSets(root, sets, readable, chapterTitles = []) {
    if (!sets.length) {
      root.append(el("p", "empty-state", "Model question sets are coming soon."));
      return;
    }
    const topicOf = (t) => {
      const m = /^Topic (\d+)\s+[—–-]\s+(.+)$/.exec(t || "");
      return m ? { n: Number(m[1]), title: m[2] } : null;
    };
    const entries = sets.map((a, i) => ({ a, i, t: topicOf(a.chapterTitle) }));
    const numbered = entries.filter((e) => e.t).sort((x, y) => x.t.n - y.t.n || x.i - y.i);
    const live = new Map();
    for (const title of chapterTitles) {
      const t = topicOf(title);
      if (t && !live.has(t.n)) live.set(t.n, t.title);
    }
    const max = Math.max(0, ...numbered.map((e) => e.t.n), ...live.keys());
    const grid = el("ul", "card-grid list-unstyled");
    grid.setAttribute("aria-label", "Model question sets");
    grid.setAttribute("role", "list");   // keeps list semantics (item n of N) where list-style:none drops them
    const add = (kicker, title, foot, unavailable) => {
      const body = el("div", "card-body");
      body.append(el("p", "card-kicker", kicker), el("h2", "h5 card-title", title));
      const card = el("div", unavailable ? "card h-100 opacity-75" : "card h-100");
      if (unavailable) card.setAttribute("aria-disabled", "true");
      card.append(body, foot, cardNumber(grid.children.length + 1));
      const li = el("li", "col");
      li.append(card);
      grid.append(li);
    };
    const setCard = (a, t) => {
      const foot = el("div", "card-footer");
      const price = priceOf(a);
      if (price) {
        foot.append(readAction(a, t ? t.title : a.chapterTitle || a.title, readable));   // D88: a priced set shows ₹ / Buy
      } else if (readable && !readable.has(a.id)) {
        foot.append(el("span", "badge text-bg-light border", "Course access required"));
      } else {
        const link = el("a", "btn btn-outline-primary btn-sm", "Read on Website");
        link.href = `/library/read/?id=${encodeURIComponent(a.id)}`;
        foot.append(link);
      }
      add(t ? `Topic ${t.n}` : "Question set", t ? t.title : a.chapterTitle || a.title, foot, false);
    };
    let next = 0;
    for (let n = 1; n <= max; n += 1) {
      if (next < numbered.length && numbered[next].t.n === n) {
        while (next < numbered.length && numbered[next].t.n === n) { setCard(numbered[next].a, numbered[next].t); next += 1; }
      } else {
        const foot = el("div", "card-footer");
        foot.append(el("span", "badge text-bg-light border", "Not yet available"));
        add(`Topic ${n}`, live.get(n) || `Topic ${n}`, foot, true);   // D84.1: untitled rows read "Topic N"; the status says "Not yet available" once, on the right
      }
    }
    for (const e of entries.filter((x) => !x.t)) setCard(e.a, null);
    root.append(grid);
  }

  const isSet = (a) => a.kind === "MCQ_PDF";

  const filterSets = (root) => window.PSUUX?.listFilter(root, { items: ".card-grid > li", label: "Search question sets", titleOf: cardTitle });

  pages["model-question-sets"] = () => catalogPage(async (assets, again) => {
    const root = $("#model-sets");
    const target = drawTarget(root, again);
    const sets = assets.filter((a) => isSet(a) && a.subjectTitle === MQS_SUBJECT);
    await loadPrices();
    renderModelSets(target, sets, await readableIds(), await subjectChapterTitles(sets[0] && sets[0].subjectId));
    swapIn(root, target, again);
    filterSets(root);
  });

  pages["model-question-set-exams"] = () => catalogPage(async (assets, again) => {
    const root = $("#exam-folders");
    const target = drawTarget(root, again);
    const subject = params.get("subject");
    if (subject && UUID_RE.test(subject)) {
      const sets = assets.filter((a) => isSet(a) && a.subjectId === subject && MQS_EXAM_RE.test(a.subjectTitle || ""));
      if (sets.length) {
        const exam = MQS_EXAM_RE.exec(sets[0].subjectTitle)[1];
        $("#page-title").textContent = `Model Question Sets for ${exam}`;
        const back = el("a", "d-inline-block mb-3", "All examinations");
        back.href = "/model-question-sets/";
        target.append(back);
        await loadPrices();
        renderModelSets(target, sets, await readableIds(), await subjectChapterTitles(subject));
        swapIn(root, target, again);
        filterSets(root);
        return;
      }
      show("info", "That examination has no published question sets yet, so all examinations are shown.");
    }
    const folders = new Map();   // subjectId → { exam, href, count }, in catalogue order
    for (const a of assets.filter(isSet)) {
      const later = MQS_EXAM_RE.exec(a.subjectTitle || "");
      if (a.subjectTitle !== MQS_SUBJECT && !later) continue;
      if (!folders.has(a.subjectId)) {
        folders.set(a.subjectId, later
          ? { exam: later[1], href: `/model-question-sets/?subject=${encodeURIComponent(a.subjectId)}`, count: 0 }
          : { ...MQS_AAI, count: 0 });
      }
      folders.get(a.subjectId).count += 1;
    }
    if (!folders.size) {
      target.append(el("p", "empty-state", "Model question sets are coming soon."));
      swapIn(root, target, again);
      filterSets(root);
      return;
    }
    const grid = el("ul", "card-grid list-unstyled");
    grid.setAttribute("aria-label", "Examinations");
    grid.setAttribute("role", "list");
    for (const { exam, href, count } of folders.values()) {
      const body = el("div", "card-body");
      body.append(el("p", "card-kicker", "Examination"), el("h2", "h5 card-title", `Model Question Sets for ${exam}`),
        el("p", "small text-body-secondary mb-0", `${count} question ${count === 1 ? "set" : "sets"}`));
      const foot = el("div", "card-footer");
      const link = el("a", "btn btn-outline-primary btn-sm", "Open question sets");
      link.href = href;
      foot.append(link);
      const card = el("div", "card h-100");
      card.append(body, foot, cardNumber(grid.children.length + 1));
      const li = el("li", "col");
      li.append(card);
      grid.append(li);
    }
    target.append(grid);
    swapIn(root, target, again);
    filterSets(root);
  });

  // D85 (0034): Previous Papers by Subject. Level 1 lists the owner's subjects in their order; ?subject=<id> lists that
  // subject's papers. Before 0034 no paper carries a subject, so the papers list directly (a folder link would loop).
  pages["previous-papers"] = () => catalogPage(async (assets, again) => {
    const root = $("#paper-folders");
    const target = drawTarget(root, again);
    const papers = assets.filter((a) => a.kind === "PAPER_PDF");
    const grid = (label) => {
      const ul = el("ul", "card-grid list-unstyled");
      ul.setAttribute("aria-label", label);
      ul.setAttribute("role", "list");
      return ul;
    };
    const row = (ul, kicker, title, foot) => {
      const body = el("div", "card-body");
      body.append(el("p", "card-kicker", kicker), el("h2", "h5 card-title", title));
      const card = el("div", "card h-100");
      card.append(body, foot, cardNumber(ul.children.length + 1));
      const li = el("li", "col");
      li.append(card);
      ul.append(li);
    };
    const paperRows = async (list) => {
      const [readable] = await Promise.all([readableIds(), loadPrices()]);
      const ul = grid("Previous papers");
      for (const a of list) {
        const p = a.paper || {};
        const foot = el("div", "card-footer");
        foot.append(readAction(a, a.title, readable));
        row(ul, [p.company, p.roleOrExam, p.year].filter(Boolean).join(" · ") || "Previous paper", a.title, foot);
      }
      return ul;
    };
    const folders = new Map();   // subjectId → { title, items }, in the owner's subject order
    for (const a of [...papers].sort((x, y) => (x.paper?.subjectOrder ?? 0) - (y.paper?.subjectOrder ?? 0)
      || (x.paper?.subjectTitle || "").localeCompare(y.paper?.subjectTitle || ""))) {
      const id = a.paper?.subjectId;
      if (!id) continue;
      if (!folders.has(id)) folders.set(id, { title: a.paper.subjectTitle || "General", items: [] });
      folders.get(id).items.push(a);
    }
    const subject = params.get("subject");
    const chosen = subject && UUID_RE.test(subject) ? folders.get(subject) : null;
    if (chosen) {
      $("#page-title").textContent = `Previous Papers: ${chosen.title}`;
      const back = el("a", "d-inline-block mb-3", "All subjects");
      back.href = "/previous-papers/";
      target.append(back, await paperRows(chosen.items));
    } else {
      if (subject) show("info", "That subject has no published papers yet, so all subjects are shown.");
      if (!papers.length) target.append(el("p", "empty-state", "Previous papers are coming soon."));
      else if (!folders.size) target.append(await paperRows(papers));
      else {
        const ul = grid("Subjects");
        for (const [id, f] of folders) {
          const foot = el("div", "card-footer");
          const link = el("a", "btn btn-outline-primary btn-sm", "Open papers");
          link.href = `/previous-papers/?subject=${encodeURIComponent(id)}`;
          link.setAttribute("aria-label", `Open papers: ${f.title}`);
          foot.append(link);
          row(ul, `${f.items.length} ${f.items.length === 1 ? "paper" : "papers"}`, f.title, foot);
        }
        target.append(ul);
      }
    }
    swapIn(root, target, again);
    window.PSUUX?.listFilter(root, { items: ".card-grid > li", label: "Search previous papers", titleOf: cardTitle });
  });

  passwordToggles();
  const page = document.body.dataset.page;
  if (pages[page]) pages[page]();
})();
