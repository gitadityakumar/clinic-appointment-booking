import { always, eventually, next, now } from "@antithesishq/bombadil";
import {
  actions,
  extract,
  getFingerprint,
  registerCustomAction,
  weighted,
  type ActionTemplate,
  type Point,
} from "@antithesishq/bombadil/browser";
import {
  back,
  clicks,
  forward,
  hovers,
  inputs,
  lastAction,
  reload,
  scroll,
  viewports,
  waitOnce,
} from "@antithesishq/bombadil/browser/defaults/actions";

// Export all default browser properties explicitly by name (rather than `export *`)
// so we retain full control over exported action generators.
export {
  noConsoleErrors,
  noHttpErrorCodes,
  noUncaughtExceptions,
  noUnhandledPromiseRejections,
} from "@antithesishq/bombadil/browser/defaults/properties";

// ---------------------------------------------------------------------------
// Unexported helpers (top-level exports must only be properties or generators)
// ---------------------------------------------------------------------------

function centerPoint(
  element: Element,
  win: Window,
): { fingerprint: ReturnType<typeof getFingerprint>; point: Point } | null {
  const rect = element.getBoundingClientRect();
  if (rect.width <= 0 || rect.height <= 0) return null;
  const x = rect.left + rect.width / 2;
  const y = rect.top + rect.height / 2;
  if (x < 0 || y < 0 || x >= win.innerWidth || y >= win.innerHeight) {
    return null;
  }
  return {
    fingerprint: getFingerprint(element),
    point: { x, y },
  };
}

function setReactInputValue(el: HTMLInputElement | HTMLTextAreaElement, value: string): void {
  const proto =
    el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  const descriptor = Object.getOwnPropertyDescriptor(proto, "value");
  if (descriptor?.set) {
    descriptor.set.call(el, value);
  } else {
    el.value = value;
  }
  el.dispatchEvent(new Event("input", { bubbles: true }));
  el.dispatchEvent(new Event("change", { bubbles: true }));
}

function parseMinutesFrom12Hour(text: string): number | null {
  const match = text.trim().match(/^(\d{1,2}):(\d{2})\s*(AM|PM)$/i);
  if (!match) return null;
  let hours = Number(match[1]);
  const minutes = Number(match[2]);
  const period = match[3].toUpperCase();
  if (period === "PM" && hours !== 12) hours += 12;
  if (period === "AM" && hours === 12) hours = 0;
  return hours * 60 + minutes;
}

const SEEDED_SERVICES = [
  { name: "General Health Consultation", price: "$120", durationMinutes: 30 },
  { name: "Comprehensive Intake & Physical Exam", price: "$220", durationMinutes: 60 },
  { name: "Follow-up & Lab Review", price: "$75", durationMinutes: 15 },
  { name: "Preventive Wellness & Lifestyle Review", price: "$160", durationMinutes: 45 },
];

// ---------------------------------------------------------------------------
// State extractors (purely observational, JSON-serializable)
// ---------------------------------------------------------------------------

const routeInfo = extract((state) => ({
  pathname: state.window.location.pathname,
  search: state.window.location.search,
  href: state.window.location.href,
}));

const emergencyBanner = extract((state) => {
  const aside = state.document.querySelector('aside[aria-label="Emergency Medical Notice"]');
  if (!aside) return { present: false, hasMedicalNotice: false, has911Link: false };
  const text = aside.textContent ?? "";
  const telLink = aside.querySelector('a[href="tel:911"]');
  return {
    present: true,
    hasMedicalNotice: text.includes("Medical Notice"),
    has911Link: telLink !== null && (telLink.textContent ?? "").includes("Call 911"),
  };
});

const headerNav = extract((state) => {
  const header = state.document.querySelector("header nav");
  if (!header) return { present: false, paths: [] as string[] };
  const paths = Array.from(header.querySelectorAll("a[href]")).map((a) => {
    const href = a.getAttribute("href") ?? "";
    try {
      return new URL(href, state.window.location.origin).pathname;
    } catch {
      return href;
    }
  });
  return { present: true, paths };
});

const pageText = extract((state) => state.document.body?.innerText ?? "");

const themeState = extract((state) => {
  const root = state.document.documentElement;
  let stored: string | null = null;
  try {
    stored = state.window.localStorage.getItem("theme");
  } catch {
    stored = null;
  }
  return {
    hasLightClass: root.classList.contains("light"),
    hasDarkClass: root.classList.contains("dark"),
    dataTheme: root.getAttribute("data-theme"),
    colorScheme: root.style.colorScheme || null,
    stored,
  };
});

const bookingState = extract((state) => {
  const doc = state.document;
  const pathname = state.window.location.pathname;
  const isBookingServicePage = pathname.startsWith("/book/") && pathname !== "/book/confirmation";

  const stepText = doc.querySelector(".island-kicker")?.textContent?.trim() ?? "";
  const isIntakeStep = isBookingServicePage && stepText.includes("Step 2 of 3");
  const isVerificationStep = isBookingServicePage && stepText.includes("Step 3 of 3");

  const slotButtons = Array.from(doc.querySelectorAll("button")).filter((btn) =>
    /^\d{1,2}:\d{2}\s*(AM|PM)$/i.test(btn.textContent?.trim() ?? ""),
  );
  const slotLabels = slotButtons.map((btn) => btn.textContent?.trim() ?? "");
  const hasSelectedSlot = Array.from(doc.querySelectorAll("span")).some(
    (s) => s.textContent?.trim() === "Slot Selected",
  );

  const selectedDateBtn = Array.from(doc.querySelectorAll("button")).find(
    (btn) =>
      btn.className.includes("bg-[#1A5BFA]") &&
      /^(Mon|Tue|Wed|Thu|Fri|Sat|Sun)/i.test(btn.textContent?.trim() ?? ""),
  );
  const selectedDateLabel = selectedDateBtn?.textContent?.trim() ?? null;

  const continueBtn = Array.from(doc.querySelectorAll('button[type="submit"]')).find((b) =>
    (b.textContent ?? "").includes("Continue to Verification"),
  ) as HTMLButtonElement | undefined;

  const verifyBtn = Array.from(doc.querySelectorAll('button[type="submit"]')).find(
    (b) =>
      (b.textContent ?? "").includes("Verify & Confirm Booking") ||
      (b.textContent ?? "").includes("Verifying & Confirming"),
  ) as HTMLButtonElement | undefined;

  const otpInput = doc.querySelector("#otp-code-input") as HTMLInputElement | null;
  const otpValue = otpInput?.value ?? null;

  const recipientParagraph = isVerificationStep
    ? Array.from(doc.querySelectorAll("p")).find((p) =>
        (p.textContent ?? "").trim().startsWith("To:"),
      )
    : undefined;
  const maskedRecipientText =
    recipientParagraph?.querySelector("strong")?.textContent?.trim() ?? null;

  const formErrorEl = isBookingServicePage
    ? Array.from(doc.querySelectorAll("div")).find(
        (d) =>
          d.className.includes("bg-red-500/10") &&
          d.className.includes("border-red-500/25") &&
          d.children.length === 0,
      )
    : undefined;
  const formErrorText = formErrorEl?.textContent?.trim() ?? null;

  const autoFillOtpBtn = Array.from(doc.querySelectorAll("button")).find((b) =>
    (b.textContent ?? "").includes("Auto-fill Code:"),
  );

  const footerHours =
    doc.querySelector("footer")?.textContent?.includes("8:30 AM – 5:00 PM") ?? false;
  const serviceHeading = doc.querySelector("h1")?.textContent?.trim() ?? "";

  return {
    isBookingServicePage,
    isIntakeStep,
    isVerificationStep,
    serviceHeading,
    slotLabels,
    hasSelectedSlot,
    selectedDateLabel,
    continueBtnPresent: continueBtn !== undefined,
    continueBtnDisabled: continueBtn?.disabled ?? false,
    verifyBtnPresent: verifyBtn !== undefined,
    verifyBtnDisabled: verifyBtn?.disabled ?? false,
    verifyBtnSubmitting: (verifyBtn?.textContent ?? "").includes("Verifying"),
    otpPresent: otpInput !== null,
    otpValue,
    maskedRecipientText,
    formErrorText,
    hasAutoFillOtpBtn: autoFillOtpBtn !== undefined,
    footerAdvertisesFivePm: footerHours,
  };
});

const patientPortalState = extract((state) => {
  const doc = state.document;
  const isPatientPage =
    state.window.location.pathname === "/patient" || state.window.location.pathname === "/patient/";
  if (!isPatientPage) {
    return {
      isPatientPage: false,
      activeCountPill: null as number | null,
      confirmedBadgeCount: 0,
      cancelledIds: [] as string[],
      hasCancelDialog: false,
    };
  }

  const activeHeading = Array.from(doc.querySelectorAll("h2")).find((h) =>
    (h.textContent ?? "").includes("Active Bookings"),
  );
  const pillText = activeHeading?.querySelector(".demo-pill")?.textContent?.trim() ?? null;
  const activeCountPill = pillText !== null && /^\d+$/.test(pillText) ? Number(pillText) : null;

  const activeSection = activeHeading?.closest("section");
  const confirmedBadgeCount = activeSection
    ? Array.from(activeSection.querySelectorAll("span")).filter((s) =>
        s.textContent?.includes("Confirmed"),
      ).length
    : 0;

  // Capture any cancellation link targets visible in past/cancelled section isn't rendered,
  // so track active appointment confirmation IDs before cancellation via hrefs.
  const activeIds = activeSection
    ? Array.from(activeSection.querySelectorAll('a[href*="/book/confirmation"]'))
        .map((a) => {
          try {
            return new URL(
              a.getAttribute("href") ?? "",
              state.window.location.origin,
            ).searchParams.get("id");
          } catch {
            return null;
          }
        })
        .filter((id): id is string => Boolean(id))
    : [];

  const hasCancelDialog = (doc.body?.textContent ?? "")
    .toLowerCase()
    .includes("confirm cancellation");

  return {
    isPatientPage: true,
    activeCountPill,
    confirmedBadgeCount,
    cancelledIds: activeIds,
    hasCancelDialog,
  };
});

const clinicPortalState = extract((state) => {
  const doc = state.document;
  const isClinicPage =
    state.window.location.pathname === "/clinic" || state.window.location.pathname === "/clinic/";
  if (!isClinicPage) {
    return {
      isClinicPage: false,
      isLoginView: false,
      isConsoleView: false,
      hasSessionToken: false,
      loginError: null as string | null,
      agendaTabCount: null as number | null,
      confirmedTableRows: 0,
      hasTable: false,
      hasDemoAutofill: false,
    };
  }

  let hasSessionToken = false;
  try {
    hasSessionToken = Boolean(state.window.sessionStorage.getItem("clinic_staff_token"));
  } catch {
    hasSessionToken = false;
  }

  const h1Text = doc.querySelector("h1")?.textContent?.trim() ?? "";
  const isLoginView = h1Text.includes("Clinical Operations Login");
  const isConsoleView = h1Text.includes("Clinical Operations Console");

  const loginErrorEl = isLoginView
    ? Array.from(doc.querySelectorAll("div")).find(
        (d) => d.className.includes("bg-red-500/10") && d.className.includes("border-red-500/25"),
      )
    : undefined;

  const agendaTabBtn = Array.from(doc.querySelectorAll("button")).find((b) =>
    (b.textContent ?? "").includes("Patient Appointments ("),
  );
  const countMatch = (agendaTabBtn?.textContent ?? "").match(/Patient Appointments \((\d+)\)/);
  const agendaTabCount = countMatch ? Number(countMatch[1]) : null;

  const table = doc.querySelector("table.demo-table");
  const confirmedTableRows = table
    ? Array.from(table.querySelectorAll("tbody tr")).filter((tr) =>
        Array.from(tr.querySelectorAll("span")).some(
          (s) => s.textContent?.trim().toLowerCase() === "confirmed",
        ),
      ).length
    : 0;

  const hasDemoAutofill = Array.from(doc.querySelectorAll("button")).some((b) =>
    (b.textContent ?? "").includes("Autofill Dr. Sarah's Credentials"),
  );

  return {
    isClinicPage: true,
    isLoginView,
    isConsoleView,
    hasSessionToken,
    loginError: loginErrorEl?.textContent?.trim() ?? null,
    agendaTabCount,
    confirmedTableRows,
    hasTable: table !== null,
    hasDemoAutofill,
  };
});

const confirmationState = extract((state) => {
  const pathname = state.window.location.pathname;
  if (pathname !== "/book/confirmation") {
    return {
      isConfirmationPage: false,
      queryId: null as string | null,
      showsNotFound: false,
      showsConfirmed: false,
      renderedRefId: null as string | null,
    };
  }
  const params = new URLSearchParams(state.window.location.search);
  const queryId = params.get("id");
  const text = (state.document.body?.textContent ?? "").toLowerCase();
  const refRow = Array.from(state.document.querySelectorAll("div")).find(
    (d) => (d.textContent ?? "").includes("Reference ID:") && d.children.length === 2,
  );
  const renderedRefId = refRow?.children[1]?.textContent?.trim() ?? null;

  return {
    isConfirmationPage: true,
    queryId,
    showsNotFound: text.includes("appointment record not found"),
    showsConfirmed: text.includes("booking confirmed"),
    renderedRefId,
  };
});

const toastErrorVisible = extract((state) =>
  Array.from(state.document.querySelectorAll('[role="status"]')).some((el) =>
    el.className.includes("border-red-500/40"),
  ),
);

const toastSuccessVisible = extract((state) =>
  Array.from(state.document.querySelectorAll('[role="status"]')).some((el) =>
    el.className.includes("border-blue-500/40"),
  ),
);

const actionTargets = extract((state) => {
  const doc = state.document;
  const pathname = state.window.location.pathname;

  const pickFirst = (el: Element | null | undefined) => (el ? centerPoint(el, state.window) : null);

  const slotButtons = Array.from(doc.querySelectorAll("button"))
    .filter((btn) => /^\d{1,2}:\d{2}\s*(AM|PM)$/i.test(btn.textContent?.trim() ?? ""))
    .map((btn) => centerPoint(btn, state.window))
    .filter((x): x is NonNullable<typeof x> => x !== null)
    .slice(0, 8);

  const dateTabButtons = Array.from(doc.querySelectorAll("button"))
    .filter((btn) => /^(Mon|Tue|Wed|Thu|Fri|Sat|Sun)/i.test(btn.textContent?.trim() ?? ""))
    .map((btn) => centerPoint(btn, state.window))
    .filter((x): x is NonNullable<typeof x> => x !== null);

  const patientNameTarget = pickFirst(doc.querySelector("#patient-name"));
  const patientEmailTarget = pickFirst(doc.querySelector("#patient-email"));
  const patientPhoneTarget = pickFirst(doc.querySelector("#patient-phone"));
  const chiefComplaintTarget = pickFirst(doc.querySelector("#chief-complaint"));
  const intakeSubmitTarget = pickFirst(
    Array.from(doc.querySelectorAll('button[type="submit"]')).find(
      (b) =>
        !(b as HTMLButtonElement).disabled &&
        (b.textContent ?? "").includes("Continue to Verification"),
    ),
  );

  const autoFillOtpTarget = pickFirst(
    Array.from(doc.querySelectorAll("button")).find((b) =>
      (b.textContent ?? "").includes("Auto-fill Code:"),
    ),
  );

  const verifySubmitTarget = pickFirst(
    Array.from(doc.querySelectorAll('button[type="submit"]')).find(
      (b) =>
        !(b as HTMLButtonElement).disabled &&
        (b.textContent ?? "").includes("Verify & Confirm Booking"),
    ),
  );

  const otpInputTarget = pickFirst(doc.querySelector("#otp-code-input"));
  const staffEmailTarget = pickFirst(doc.querySelector("#staff-email"));
  const staffPasscodeTarget = pickFirst(doc.querySelector("#staff-passcode"));
  const staffSubmitTarget = pickFirst(
    Array.from(doc.querySelectorAll('button[type="submit"]')).find((b) =>
      (b.textContent ?? "").includes("Access Doctor Console"),
    ),
  );
  const demoAutofillTarget = pickFirst(
    Array.from(doc.querySelectorAll("button")).find((b) =>
      (b.textContent ?? "").includes("Autofill Dr. Sarah's Credentials"),
    ),
  );

  const activeEl = doc.activeElement;
  const activeTag = activeEl?.tagName ?? "";
  const activeId = activeEl?.id ?? "";

  const bookLink = pickFirst(doc.querySelector('header nav a[href="/book"]'));
  const patientLink = pickFirst(doc.querySelector('header nav a[href="/patient"]'));
  const clinicLink = pickFirst(doc.querySelector('header nav a[href="/clinic"]'));

  return {
    pathname,
    slotButtons,
    dateTabButtons,
    patientNameTarget,
    patientEmailTarget,
    patientPhoneTarget,
    chiefComplaintTarget,
    intakeSubmitTarget,
    autoFillOtpTarget,
    verifySubmitTarget,
    otpInputTarget,
    staffEmailTarget,
    staffPasscodeTarget,
    staffSubmitTarget,
    demoAutofillTarget,
    activeTag,
    activeId,
    bookLink,
    patientLink,
    clinicLink,
  };
});

// ---------------------------------------------------------------------------
// Custom actions (strictly for multi-field gates & unlinked edge routes)
// ---------------------------------------------------------------------------

// Gate action: fills valid intake fields with caller-supplied generated values
// and submits to reach Step 3 (OTP verification) within short fuzz runs.
const fillAndSubmitIntake = registerCustomAction(
  "fillAndSubmitIntake",
  async (document, _window, name: string, email: string, phone: string, complaint: string) => {
    const nameEl = document.querySelector<HTMLInputElement>("#patient-name");
    const emailEl = document.querySelector<HTMLInputElement>("#patient-email");
    const phoneEl = document.querySelector<HTMLInputElement>("#patient-phone");
    const complaintEl = document.querySelector<HTMLTextAreaElement>("#chief-complaint");
    const submitBtn = Array.from(
      document.querySelectorAll<HTMLButtonElement>('button[type="submit"]'),
    ).find((b) => (b.textContent ?? "").includes("Continue to Verification"));

    if (!nameEl || !emailEl || !complaintEl || !submitBtn) {
      return;
    }

    setReactInputValue(nameEl, name);
    setReactInputValue(emailEl, email);
    if (phoneEl) {
      setReactInputValue(phoneEl, phone);
    }
    setReactInputValue(complaintEl, complaint);
    await new Promise((resolve) => setTimeout(resolve, 50));

    if (!submitBtn.disabled) {
      submitBtn.click();
    }
  },
);

// Gate action: logs into the clinic staff console using the app's documented
// demo credentials (routes/clinic/index.tsx:124-127).
const loginWithDemoStaffGate = registerCustomAction("loginWithDemoStaffGate", async (document) => {
  const emailEl = document.querySelector<HTMLInputElement>("#staff-email");
  const passcodeEl = document.querySelector<HTMLInputElement>("#staff-passcode");
  const submitBtn = Array.from(
    document.querySelectorAll<HTMLButtonElement>('button[type="submit"]'),
  ).find((b) => (b.textContent ?? "").includes("Access Doctor Console"));
  if (!emailEl || !passcodeEl || !submitBtn) return;

  // Documented demo credentials from the app's own "[Demo: Autofill Dr. Sarah's Credentials]" button.
  setReactInputValue(emailEl, "doctor@apexwellnessclinic.com");
  setReactInputValue(passcodeEl, "clinic2026");
  await new Promise((resolve) => setTimeout(resolve, 50));
  submitBtn.click();
});

// Navigates to an unlinked confirmation edge URL (e.g. unknown or empty ID)
// because no UI button links directly to nonexistent confirmation IDs.
const visitConfirmationUrl = registerCustomAction(
  "visitConfirmationUrl",
  async (_document, window, pathWithSearch: string) => {
    window.location.assign(pathWithSearch);
  },
);

// Navigates to an unlinked unknown service route to exercise the error contract.
const visitUnknownServiceRoute = registerCustomAction(
  "visitUnknownServiceRoute",
  async (_document, window, serviceId: string) => {
    window.location.assign(`/book/${encodeURIComponent(serviceId)}`);
  },
);

// ---------------------------------------------------------------------------
// Domain-specific properties (one export, one contract, grounded in evidence)
// ---------------------------------------------------------------------------

// Contract: README.md ("Emergency medical triage banner with instant crisis alerts")
// and EmergencyBanner.tsx (present in __root.tsx shell across every route).
export const emergencyBannerAlwaysVisible = always(
  () =>
    emergencyBanner.current.present &&
    emergencyBanner.current.hasMedicalNotice &&
    emergencyBanner.current.has911Link,
);

// Contract: Header.tsx renders navigation links to /, /book, /patient, and /clinic on every route.
export const headerNavigationAlwaysPresent = always(() => {
  const nav = headerNav.current;
  if (!nav.present) return false;
  return (
    nav.paths.includes("/") &&
    nav.paths.includes("/book") &&
    nav.paths.includes("/patient") &&
    nav.paths.includes("/clinic")
  );
});

// Contract: packages/db/src/seed.ts defines 4 active services displayed on / and /book.
export const serviceCatalogMatchesSeededServices = always(() => {
  const path = routeInfo.current.pathname;
  if (path !== "/" && path !== "/book" && path !== "/book/") return true;
  const text = pageText.current;
  // Ignore transient client-side router frames that still show the previous route's DOM.
  const onHomeCatalog = path === "/" && text.includes("Select Your Consultation");
  const onBookCatalog =
    (path === "/book" || path === "/book/") && text.includes("Select Your Consultation Type");
  if (!onHomeCatalog && !onBookCatalog) return true;
  return SEEDED_SERVICES.every((svc) => text.includes(svc.name) && text.includes(svc.price));
});

// Contract: packages/core/src/slots.ts generates distinct candidate slot times for a date.
export const noDuplicateTimeSlots = always(() => {
  const s = bookingState.current;
  if (!s.isBookingServicePage || s.slotLabels.length === 0) return true;
  return new Set(s.slotLabels).size === s.slotLabels.length;
});

// Contract: routes/book/$serviceId.tsx:680 disables "Continue to Verification" when no slot is selected.
export const continueToVerificationGatedBySlot = always(() => {
  const s = bookingState.current;
  if (!s.isIntakeStep || !s.continueBtnPresent) return true;
  if (!s.hasSelectedSlot) {
    return s.continueBtnDisabled;
  }
  return true;
});

// Contract: packages/core/src/otp.ts & routes/book/$serviceId.tsx:764,768 —
// OTP input only accepts digits and at most 6 characters.
export const otpInputDigitsOnly = always(() => {
  const s = bookingState.current;
  if (!s.isVerificationStep || !s.otpPresent || s.otpValue === null) return true;
  return /^\d{0,6}$/.test(s.otpValue);
});

// Contract: routes/book/$serviceId.tsx:776 disables "Verify & Confirm Booking" unless 6 digits entered.
export const verifyButtonGatedBySixDigits = always(() => {
  const s = bookingState.current;
  if (!s.isVerificationStep || !s.verifyBtnPresent || s.otpValue === null) return true;
  if (s.otpValue.length !== 6) {
    return s.verifyBtnDisabled;
  }
  return true;
});

// Contract: README.md ("masked recipient preview") and packages/core/src/otp.ts:54-70.
export const otpMaskedRecipientDisplayed = always(() => {
  const s = bookingState.current;
  if (!s.isVerificationStep || s.maskedRecipientText === null) return true;
  const recipient = s.maskedRecipientText;
  const hasMaskChar = recipient.includes("•") || recipient.includes("*");
  const hasRawPhoneDigits = /\d{7,}/.test(recipient.replace(/\D/g, ""));
  return hasMaskChar && !hasRawPhoneDigits;
});

// Contract: routes/book/$serviceId.tsx:124-158 — invalid intake errors keep user on Step 2.
export const intakeErrorKeepsUserOnIntakeStep = always(() => {
  const s = bookingState.current;
  if (!s.isBookingServicePage || s.formErrorText === null) return true;
  if (
    s.formErrorText.includes("Please select an available") ||
    s.formErrorText.includes("Please enter your legal name") ||
    s.formErrorText.includes("valid contact email") ||
    s.formErrorText.includes("phone number") ||
    s.formErrorText.includes("at least 5 characters")
  ) {
    return s.isIntakeStep && !s.isVerificationStep;
  }
  return true;
});

// Contract: routes/book/$serviceId.tsx:217-287 — submitting OTP must resolve to
// either confirmation navigation or an error message/toast within 10 seconds.
export const verificationSubmitResolves = always(
  now(() => bookingState.current.verifyBtnSubmitting).implies(
    eventually(
      () =>
        confirmationState.current.isConfirmationPage ||
        bookingState.current.formErrorText !== null ||
        toastErrorVisible.current ||
        toastSuccessVisible.current,
    ).within(10, "seconds"),
  ),
);

// Contract: routes/clinic/index.tsx:73-108 & server-fns.ts:683-700 —
// invalid credentials keep the login view visible and do not create a staff session token.
export const invalidStaffLoginStaysLoggedOut = always(() => {
  const c = clinicPortalState.current;
  if (!c.isClinicPage || c.loginError === null) return true;
  return c.isLoginView && !c.isConsoleView && !c.hasSessionToken;
});

// Contract: routes/clinic/index.tsx:57-64,89,111-121 — authenticated console view
// requires a non-empty `clinic_staff_token` in sessionStorage.
export const staffConsoleRequiresSessionToken = always(() => {
  const c = clinicPortalState.current;
  if (!c.isClinicPage || !c.isConsoleView) return true;
  return c.hasSessionToken;
});

// Contract: routes/clinic/index.tsx:313,381,478 — Agenda tab header count
// equals the number of confirmed appointment rows in the table.
export const staffAgendaCountMatchesConfirmedRows = always(() => {
  const c = clinicPortalState.current;
  if (!c.isClinicPage || !c.isConsoleView || !c.hasTable || c.agendaTabCount === null) {
    return true;
  }
  return c.agendaTabCount === c.confirmedTableRows;
});

// Contract: routes/patient/index.tsx:160-161,194 — Active Bookings count pill
// matches the number of confirmed appointment cards shown in that section.
export const patientActiveCountMatchesConfirmedCards = always(() => {
  const p = patientPortalState.current;
  if (!p.isPatientPage || p.activeCountPill === null) return true;
  return p.activeCountPill === p.confirmedBadgeCount;
});

// Contract: routes/book/confirmation.tsx:37-46 — missing or unknown appointment ID
// must render "Appointment Record Not Found" instead of another patient's record.
export const confirmationUnknownIdShowsNotFound = always(() => {
  const conf = confirmationState.current;
  if (!conf.isConfirmationPage) return true;
  const id = conf.queryId ?? "";
  if (id === "" || id.startsWith("nonexistent-")) {
    return conf.showsNotFound && !conf.showsConfirmed;
  }
  return true;
});

// Contract: ThemeToggle.tsx:26-32,58-63 & __root.tsx:12 —
// html class, data-theme, colorScheme, and stored localStorage theme must stay consistent.
export const themeAttributesConsistent = always(() => {
  const t = themeState.current;
  if (!t.dataTheme) return true;
  const classMatches =
    (t.dataTheme === "dark" && t.hasDarkClass && !t.hasLightClass) ||
    (t.dataTheme === "light" && t.hasLightClass && !t.hasDarkClass);
  const schemeMatches = t.colorScheme === null || t.colorScheme === t.dataTheme;
  const storedMatches = t.stored === null || t.stored === t.dataTheme;
  return classMatches && schemeMatches && storedMatches;
});

// Contract: packages/config/src/clinic.config.ts:83 displays "Monday – Friday: 8:30 AM – 5:00 PM".
// On any seeded service, Friday's last bookable slot should finish at 5:00 PM (1020 minutes).
export const fridayHoursMatchAdvertised = always(() => {
  const s = bookingState.current;
  if (
    !s.isBookingServicePage ||
    !s.footerAdvertisesFivePm ||
    !s.selectedDateLabel?.toLowerCase().startsWith("fri") ||
    s.slotLabels.length === 0
  ) {
    return true;
  }
  const matchedService = SEEDED_SERVICES.find((svc) => svc.name === s.serviceHeading);
  if (!matchedService) return true;
  const latestStartMin = Math.max(
    ...s.slotLabels
      .map((label) => parseMinutesFrom12Hour(label))
      .filter((m): m is number => m !== null),
  );
  // Footer advertises closing at 5:00 PM (17 * 60 = 1020 minutes).
  return latestStartMin + matchedService.durationMinutes >= 17 * 60;
});

// Contract: routes/book/confirmation.tsx — navigating to a concrete confirmation ID
// must display that exact Reference ID, never a different appointment.
export const confirmationIdMatchesRenderedRecord = always(() => {
  const conf = confirmationState.current;
  if (!conf.isConfirmationPage || conf.showsNotFound) return true;
  if (!conf.queryId || !conf.renderedRefId) return true;
  return conf.renderedRefId === conf.queryId;
});

// ---------------------------------------------------------------------------
// Action generators (combining Bombadil defaults + guarded domain actions)
// ---------------------------------------------------------------------------

// Valid/invalid OTP typing when the verification input is visible.
const otpFuzzActions = actions(() => {
  const t = actionTargets.current;
  const b = bookingState.current;
  if (!b.isVerificationStep || !t.otpInputTarget) return [];

  const result: ActionTemplate[] = [
    { Click: t.otpInputTarget },
    // Generated valid-length digits (often wrong code -> tests attempt lockout & reject path)
    { TypeText: { text: { Regexp: "[0-9]{6}" } } },
    // Generated non-digit / overlong inputs -> tests otpInputDigitsOnly
    { TypeText: { text: { Regexp: "[a-zA-Z!@#0-9]{1,8}" } } },
  ];

  if (t.autoFillOtpTarget) {
    result.push({ Click: t.autoFillOtpTarget });
  }
  if (t.verifySubmitTarget) {
    result.push({ Click: t.verifySubmitTarget });
  }
  return result;
});

// Intake form actions on /book/$serviceId Step 2.
// Combines generated invalid/valid inputs with a gate call to reach Step 3 OTP verification.
const bookingIntakeActions = actions(() => {
  const b = bookingState.current;
  const t = actionTargets.current;
  if (!b.isBookingServicePage) return [];

  const result: ActionTemplate[] = [];
  for (const target of t.dateTabButtons) {
    result.push({ Click: target });
  }
  for (const target of t.slotButtons) {
    result.push({ Click: target });
  }

  if (b.isIntakeStep) {
    // Generated field-level inputs (accept & reject directions) via built-in TypeText.
    if (t.patientNameTarget) result.push({ Click: t.patientNameTarget });
    if (t.patientEmailTarget) result.push({ Click: t.patientEmailTarget });
    if (t.patientPhoneTarget) result.push({ Click: t.patientPhoneTarget });
    if (t.chiefComplaintTarget) result.push({ Click: t.chiefComplaintTarget });
    if (t.activeId === "patient-name") {
      result.push({ TypeText: { text: { Regexp: "[A-Za-z ]{1,30}" } } });
    }
    if (t.activeId === "patient-email") {
      result.push({ TypeText: { text: "Email" } });
      result.push({ TypeText: { text: { Regexp: "[a-z0-9]{2,10}" } } });
    }
    if (t.activeId === "patient-phone") {
      result.push({ TypeText: { text: { Regexp: "\\+1555[0-9]{7}" } } });
      result.push({ TypeText: { text: { Regexp: "[0-9]{1,5}" } } });
    }
    if (t.activeId === "chief-complaint") {
      result.push({ TypeText: { text: { Text: [1, 60] } } });
    }
    if (t.intakeSubmitTarget) {
      result.push({ Click: t.intakeSubmitTarget });
    }
  }

  if (b.isIntakeStep && b.hasSelectedSlot) {
    // Gate helper alongside the generated field branches above so Step 3 (OTP verification)
    // is reliably reached within bounded 30s runs. registerCustomAction requires concrete JSON.
    result.push(
      fillAndSubmitIntake(
        "Alex Rivera",
        "alex.rivera@example.com",
        "+15552345678",
        "Annual checkup and blood pressure review",
      ),
    );
    // Known boundary cases added beside the generated TypeText inputs above:
    // chief complaint < 5 chars (triage.ts:9) and phone < 7 digits (server-fns.ts:257).
    result.push(
      fillAndSubmitIntake("Alex Rivera", "alex.rivera@example.com", "+15552345678", "hi"),
    );
    result.push(
      fillAndSubmitIntake(
        "Alex Rivera",
        "alex.rivera@example.com",
        "123",
        "Annual checkup and blood pressure review",
      ),
    );
  }

  return result;
});

// Staff login actions on /clinic login view.
const staffLoginActions = actions(() => {
  const c = clinicPortalState.current;
  const t = actionTargets.current;
  if (!c.isClinicPage || !c.isLoginView) return [];

  const result: ActionTemplate[] = [];
  if (t.demoAutofillTarget) {
    result.push({ Click: t.demoAutofillTarget });
  }
  result.push(loginWithDemoStaffGate());

  if (t.staffEmailTarget) {
    result.push({ Click: t.staffEmailTarget });
  }
  if (t.staffPasscodeTarget) {
    result.push({ Click: t.staffPasscodeTarget });
  }
  if (t.activeId === "staff-email") {
    result.push({ TypeText: { text: "Email" } });
  }
  if (t.activeId === "staff-passcode") {
    result.push({ TypeText: { text: { Regexp: "[a-zA-Z0-9!@#$]{3,16}" } } });
  }
  if (t.staffSubmitTarget) {
    result.push({ Click: t.staffSubmitTarget });
  }
  return result;
});

// Targeted route exploration so fuzzing reliably reaches /book, /patient, /clinic,
// and unlinked confirmation edge URLs.
const routeDiscoveryActions = actions(() => {
  const t = actionTargets.current;
  const result: ActionTemplate[] = [];
  if (t.bookLink) result.push({ Click: t.bookLink });
  if (t.patientLink) result.push({ Click: t.patientLink });
  if (t.clinicLink) result.push({ Click: t.clinicLink });

  // Edge URLs with no in-app links: test confirmation fallback & empty ID contract.
  if (t.pathname !== "/book/confirmation") {
    result.push(visitConfirmationUrl("/book/confirmation?id=nonexistent-bombadil-check"));
    result.push(visitConfirmationUrl("/book/confirmation"));
  }
  if (!t.pathname.startsWith("/book/")) {
    result.push(visitUnknownServiceRoute("does-not-exist"));
  }
  return result;
});

// Keep default browser exploration active alongside our domain-specific generators.
const navigationActions = weighted([
  [4, back],
  [2, forward],
  [2, reload],
]);

export const appActions = weighted([
  [35, clicks],
  [15, inputs],
  [10, scroll],
  [4, hovers],
  [4, viewports],
  [4, navigationActions],
  [4, waitOnce],
  [12, bookingIntakeActions],
  [8, otpFuzzActions],
  [8, staffLoginActions],
  [4, routeDiscoveryActions],
]);

// Contract: ThemeToggle.tsx:58-63 persists theme in localStorage; a "Wait" action
// or page reload must not unexpectedly flip the active theme.
export const themePersistsAcrossReloadAndWait = always(
  now(() => {
    const theme = themeState.current.dataTheme;
    const action = lastAction.current;
    if (!theme || (action !== "Reload" && action !== "Wait")) {
      return true;
    }
    return next(() => {
      const nextTheme = themeState.current.dataTheme;
      return nextTheme === null || nextTheme === theme;
    });
  }),
);
