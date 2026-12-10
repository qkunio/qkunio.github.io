import { useCallback, useEffect, useRef, useState, type MouseEvent } from "react";
import { LivingAsciiBackground } from "./components/LivingAsciiBackground";
import { profile } from "./data/profile";

const MOBILE_MEDIA_QUERY = "(max-width: 960px)";
const AXIS_LOCK_THRESHOLD = 8;
const VERTICAL_SCRUB_MULTIPLIER = 1.15;
const SWIPE_DISTANCE_THRESHOLD = 36;
const SWIPE_VELOCITY_THRESHOLD = 0.35;
const SWIPE_MIN_FLICK_DISTANCE = 14;
const WHEEL_DELTA_THRESHOLD = 8;
const WHEEL_FLIP_COOLDOWN_MS = 420;
const SCROLL_BOUNDARY_TOLERANCE = 2;

const sections = [
  { id: "about", label: "About" },
  { id: "internship", label: "Internship" },
  { id: "projects", label: "Projects" },
  { id: "contact", label: "Contact" },
] as const;

type SectionId = (typeof sections)[number]["id"];

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function getSectionElements(): HTMLElement[] {
  return sections
    .map((section) => document.getElementById(section.id))
    .filter((element): element is HTMLElement => element !== null);
}

function getClosestSectionIndex(scrollLeft: number, sectionElements: HTMLElement[]): number {
  let closestIndex = 0;
  let closestDistance = Number.POSITIVE_INFINITY;

  for (let i = 0; i < sectionElements.length; i += 1) {
    const distance = Math.abs(sectionElements[i].offsetLeft - scrollLeft);
    if (distance < closestDistance) {
      closestDistance = distance;
      closestIndex = i;
    }
  }

  return closestIndex;
}

function canSectionScrollVertically(
  section: HTMLElement | undefined,
  direction: "up" | "down",
): boolean {
  if (!section) {
    return false;
  }

  if (section.scrollHeight <= section.clientHeight + SCROLL_BOUNDARY_TOLERANCE) {
    return false;
  }

  if (direction === "down") {
    return (
      section.scrollTop + section.clientHeight <
      section.scrollHeight - SCROLL_BOUNDARY_TOLERANCE
    );
  }

  return section.scrollTop > SCROLL_BOUNDARY_TOLERANCE;
}

const PAGE_REVEAL_FALLBACK_MS = 3500;

function App() {
  const [activeSection, setActiveSection] = useState<SectionId>("about");
  const [isPageReady, setIsPageReady] = useState(false);
  const [isMobile, setIsMobile] = useState(() =>
    typeof window !== "undefined" ? window.matchMedia(MOBILE_MEDIA_QUERY).matches : false,
  );
  const activeSectionRef = useRef<SectionId>("about");
  const pageRootRef = useRef<HTMLDivElement | null>(null);
  const contentRef = useRef<HTMLElement | null>(null);
  const scrollAnimFrameRef = useRef(0);
  const animatingTargetIndexRef = useRef<number | null>(null);

  activeSectionRef.current = activeSection;

  const handleBackgroundReady = useCallback(() => {
    setIsPageReady(true);
  }, []);

  useEffect(() => {
    if (isPageReady) {
      return;
    }

    const fallbackTimer = window.setTimeout(() => {
      setIsPageReady(true);
    }, PAGE_REVEAL_FALLBACK_MS);

    return () => {
      window.clearTimeout(fallbackTimer);
    };
  }, [isPageReady]);

  const restoreMobileSnapStyles = useCallback((content: HTMLElement) => {
    content.style.scrollSnapType = "";
    content.style.scrollBehavior = "";
  }, []);

  const cancelMobileScrollAnimation = useCallback(() => {
    if (scrollAnimFrameRef.current) {
      window.cancelAnimationFrame(scrollAnimFrameRef.current);
      scrollAnimFrameRef.current = 0;
    }
    animatingTargetIndexRef.current = null;
  }, []);

  const animateToMobileSection = useCallback(
    (targetIndex: number) => {
      const content = contentRef.current;
      if (!content) {
        return;
      }

      const sectionElements = getSectionElements();
      if (sectionElements.length === 0) {
        return;
      }

      const clampedIndex = clamp(targetIndex, 0, sectionElements.length - 1);
      const maxScrollLeft = Math.max(0, content.scrollWidth - content.clientWidth);
      const targetLeft = clamp(sectionElements[clampedIndex].offsetLeft, 0, maxScrollLeft);

      cancelMobileScrollAnimation();

      const prefersReducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      const startLeft = content.scrollLeft;
      const distance = targetLeft - startLeft;

      if (prefersReducedMotion || Math.abs(distance) < 1) {
        content.style.scrollSnapType = "none";
        content.style.scrollBehavior = "auto";
        content.scrollLeft = targetLeft;
        restoreMobileSnapStyles(content);
        setActiveSection(sections[clampedIndex].id);
        return;
      }

      content.style.scrollSnapType = "none";
      content.style.scrollBehavior = "auto";
      animatingTargetIndexRef.current = clampedIndex;

      const pagesDistance = Math.abs(distance) / Math.max(content.clientWidth, 1);
      const duration = Math.round(clamp(160 + Math.min(pagesDistance, 3) * 90, 160, 420));
      const startedAt = performance.now();

      const step = (now: number) => {
        const progress = clamp((now - startedAt) / duration, 0, 1);
        const eased = 1 - Math.pow(1 - progress, 3);
        content.scrollLeft = startLeft + distance * eased;

        if (progress < 1) {
          scrollAnimFrameRef.current = window.requestAnimationFrame(step);
          return;
        }

        scrollAnimFrameRef.current = 0;
        animatingTargetIndexRef.current = null;
        content.scrollLeft = targetLeft;
        restoreMobileSnapStyles(content);
        setActiveSection(sections[clampedIndex].id);
      };

      scrollAnimFrameRef.current = window.requestAnimationFrame(step);
    },
    [cancelMobileScrollAnimation, restoreMobileSnapStyles],
  );

  useEffect(() => {
    const mediaQuery = window.matchMedia(MOBILE_MEDIA_QUERY);
    const handleMediaChange = (event: MediaQueryListEvent) => {
      setIsMobile(event.matches);
    };

    setIsMobile(mediaQuery.matches);
    mediaQuery.addEventListener("change", handleMediaChange);

    return () => {
      mediaQuery.removeEventListener("change", handleMediaChange);
    };
  }, []);

  useEffect(() => {
    if (isMobile) {
      return;
    }

    const elements = getSectionElements();
    const observer = new IntersectionObserver(
      (entries) => {
        const visibleEntries = entries
          .filter((entry) => entry.isIntersecting)
          .sort((a, b) => b.intersectionRatio - a.intersectionRatio);

        if (visibleEntries[0]) {
          setActiveSection(visibleEntries[0].target.id as SectionId);
        }
      },
      {
        root: null,
        rootMargin: "-20% 0px -55% 0px",
        threshold: [0.2, 0.35, 0.5, 0.7],
      },
    );

    elements.forEach((element) => observer.observe(element));

    return () => {
      observer.disconnect();
    };
  }, [isMobile]);

  useEffect(() => {
    if (!isMobile) {
      return;
    }

    const pageRoot = pageRootRef.current;
    const content = contentRef.current;
    if (!pageRoot || !content) {
      return;
    }

    window.scrollTo(0, 0);

    type GestureMode =
      | "idle"
      | "pending"
      | "native-horizontal"
      | "native-vertical"
      | "vertical-scrub"
      | "sidebar-horizontal-scrub"
      | "ignored";

    let gestureMode: GestureMode = "idle";
    let activeTouchId: number | null = null;
    let startX = 0;
    let startY = 0;
    let lastX = 0;
    let lastY = 0;
    let startTime = 0;
    let startScrollLeft = 0;
    let startIndex = 0;
    let startedInContent = false;
    let touchTarget: EventTarget | null = null;
    let wasInterruptedAnimation = false;
    let lastWheelFlipAt = 0;

    const syncActiveSectionFromScroll = () => {
      const width = content.clientWidth;
      if (width <= 0) {
        return;
      }

      const index = clamp(Math.round(content.scrollLeft / width), 0, sections.length - 1);
      setActiveSection(sections[index].id);
    };

    const initialSections = getSectionElements();
    const initialIndex = sections.findIndex((section) => section.id === activeSectionRef.current);
    if (initialIndex >= 0 && initialSections[initialIndex]) {
      const maxScrollLeft = Math.max(0, content.scrollWidth - content.clientWidth);
      const initialLeft = clamp(initialSections[initialIndex].offsetLeft, 0, maxScrollLeft);
      content.style.scrollSnapType = "none";
      content.style.scrollBehavior = "auto";
      content.scrollLeft = initialLeft;
      restoreMobileSnapStyles(content);
    }

    syncActiveSectionFromScroll();

    const findTrackedTouch = (touches: TouchList): Touch | null => {
      if (activeTouchId !== null) {
        for (let i = 0; i < touches.length; i += 1) {
          if (touches[i].identifier === activeTouchId) {
            return touches[i];
          }
        }
      }
      return touches[0] ?? null;
    };

    const hasTrackedTouchEnded = (changedTouches: TouchList): boolean => {
      if (activeTouchId === null) {
        return true;
      }
      for (let i = 0; i < changedTouches.length; i += 1) {
        if (changedTouches[i].identifier === activeTouchId) {
          return true;
        }
      }
      return false;
    };

    const resetGestureState = () => {
      gestureMode = "idle";
      activeTouchId = null;
      touchTarget = null;
      wasInterruptedAnimation = false;
    };

    const handleTouchStart = (event: TouchEvent) => {
      if (event.touches.length > 1) {
        if (
          gestureMode === "vertical-scrub" ||
          gestureMode === "sidebar-horizontal-scrub" ||
          wasInterruptedAnimation
        ) {
          animateToMobileSection(startIndex);
        }
        resetGestureState();
        gestureMode = "ignored";
        return;
      }

      const touch = event.touches[0];
      if (!touch) {
        return;
      }

      const sectionElements = getSectionElements();
      const interruptedTarget = animatingTargetIndexRef.current;

      if (interruptedTarget !== null) {
        cancelMobileScrollAnimation();
        wasInterruptedAnimation = true;
        startIndex = interruptedTarget;
      } else {
        wasInterruptedAnimation = false;
        startIndex = getClosestSectionIndex(content.scrollLeft, sectionElements);
      }

      gestureMode = "pending";
      activeTouchId = touch.identifier;
      startX = touch.clientX;
      startY = touch.clientY;
      lastX = touch.clientX;
      lastY = touch.clientY;
      startTime = performance.now();
      startScrollLeft = content.scrollLeft;
      touchTarget = event.target;
      startedInContent = event.target instanceof Node && content.contains(event.target);
    };

    const handleTouchMove = (event: TouchEvent) => {
      if (gestureMode === "idle" || gestureMode === "ignored") {
        return;
      }

      if (event.touches.length > 1) {
        if (
          gestureMode === "vertical-scrub" ||
          gestureMode === "sidebar-horizontal-scrub" ||
          wasInterruptedAnimation
        ) {
          animateToMobileSection(startIndex);
        }
        resetGestureState();
        gestureMode = "ignored";
        return;
      }

      const touch = findTrackedTouch(event.touches);
      if (!touch) {
        return;
      }

      const dx = touch.clientX - startX;
      const dy = touch.clientY - startY;
      lastX = touch.clientX;
      lastY = touch.clientY;

      if (gestureMode === "pending") {
        if (Math.abs(dx) <= AXIS_LOCK_THRESHOLD && Math.abs(dy) <= AXIS_LOCK_THRESHOLD) {
          return;
        }

        if (Math.abs(dx) >= Math.abs(dy)) {
          if (startedInContent) {
            gestureMode = "native-horizontal";
            restoreMobileSnapStyles(content);
            return;
          }

          gestureMode = "sidebar-horizontal-scrub";
          content.style.scrollSnapType = "none";
          content.style.scrollBehavior = "auto";
        } else {
          const sectionElements = getSectionElements();
          const activeSectionEl = sectionElements[startIndex];
          const startedInsideActiveSection =
            touchTarget instanceof Node && Boolean(activeSectionEl?.contains(touchTarget));
          const scrollDirection = dy < 0 ? "down" : "up";

          if (
            startedInsideActiveSection &&
            canSectionScrollVertically(activeSectionEl, scrollDirection)
          ) {
            gestureMode = "native-vertical";
            restoreMobileSnapStyles(content);
            return;
          }

          gestureMode = "vertical-scrub";
          content.style.scrollSnapType = "none";
          content.style.scrollBehavior = "auto";
        }
      }

      if (gestureMode === "vertical-scrub") {
        if (event.cancelable) {
          event.preventDefault();
        }
        const maxScrollLeft = Math.max(0, content.scrollWidth - content.clientWidth);
        content.scrollLeft = clamp(
          startScrollLeft - dy * VERTICAL_SCRUB_MULTIPLIER,
          0,
          maxScrollLeft,
        );
        return;
      }

      if (gestureMode === "sidebar-horizontal-scrub") {
        if (event.cancelable) {
          event.preventDefault();
        }
        const maxScrollLeft = Math.max(0, content.scrollWidth - content.clientWidth);
        content.scrollLeft = clamp(startScrollLeft - dx, 0, maxScrollLeft);
      }
    };

    const handleTouchEndOrCancel = (event: TouchEvent) => {
      if (gestureMode === "idle") {
        return;
      }

      if (gestureMode === "ignored") {
        if (event.touches.length === 0) {
          resetGestureState();
        }
        return;
      }

      if (!hasTrackedTouchEnded(event.changedTouches) && event.touches.length > 0) {
        return;
      }

      const endedTouch = findTrackedTouch(event.changedTouches);
      if (endedTouch) {
        lastX = endedTouch.clientX;
        lastY = endedTouch.clientY;
      }

      const mode = gestureMode;
      const interrupted = wasInterruptedAnimation;
      const originIndex = startIndex;
      const dt = Math.max(performance.now() - startTime, 1);

      if (mode === "vertical-scrub" || mode === "sidebar-horizontal-scrub") {
        const sectionElements = getSectionElements();
        const delta = mode === "vertical-scrub" ? lastY - startY : lastX - startX;
        const velocity = delta / dt;
        const shouldAdvance =
          Math.abs(delta) >= SWIPE_DISTANCE_THRESHOLD ||
          (Math.abs(velocity) >= SWIPE_VELOCITY_THRESHOLD &&
            Math.abs(delta) >= SWIPE_MIN_FLICK_DISTANCE);
        const targetIndex = shouldAdvance
          ? clamp(originIndex + (delta < 0 ? 1 : -1), 0, sectionElements.length - 1)
          : originIndex;

        resetGestureState();
        animateToMobileSection(targetIndex);
        return;
      }

      resetGestureState();

      if (mode === "pending" && interrupted) {
        animateToMobileSection(originIndex);
      }
    };

    const handleWheel = (event: WheelEvent) => {
      const unitScale =
        event.deltaMode === WheelEvent.DOM_DELTA_LINE
          ? 16
          : event.deltaMode === WheelEvent.DOM_DELTA_PAGE
            ? content.clientHeight || 400
            : 1;
      const deltaX = event.deltaX * unitScale;
      const deltaY = event.deltaY * unitScale;

      if (Math.abs(deltaX) > Math.abs(deltaY)) {
        if (animatingTargetIndexRef.current !== null) {
          cancelMobileScrollAnimation();
          restoreMobileSnapStyles(content);
        }
        return;
      }

      if (Math.abs(deltaY) === 0) {
        return;
      }

      const sectionElements = getSectionElements();
      const currentIndex =
        animatingTargetIndexRef.current ??
        getClosestSectionIndex(content.scrollLeft, sectionElements);
      const activeSectionEl = sectionElements[currentIndex];
      const wheelInActiveSection =
        event.target instanceof Node && Boolean(activeSectionEl?.contains(event.target));
      const scrollDirection = deltaY > 0 ? "down" : "up";

      if (
        wheelInActiveSection &&
        canSectionScrollVertically(activeSectionEl, scrollDirection)
      ) {
        return;
      }

      const now = performance.now();
      const inCooldown = now - lastWheelFlipAt < WHEEL_FLIP_COOLDOWN_MS;

      if (Math.abs(deltaY) < WHEEL_DELTA_THRESHOLD) {
        if (inCooldown && event.cancelable) {
          event.preventDefault();
        }
        return;
      }

      if (event.cancelable) {
        event.preventDefault();
      }

      if (inCooldown) {
        return;
      }

      const nextIndex = clamp(
        currentIndex + (deltaY > 0 ? 1 : -1),
        0,
        sectionElements.length - 1,
      );
      lastWheelFlipAt = now;

      if (nextIndex !== currentIndex) {
        animateToMobileSection(nextIndex);
      }
    };

    content.addEventListener("scroll", syncActiveSectionFromScroll, { passive: true });
    pageRoot.addEventListener("touchstart", handleTouchStart, { passive: true });
    pageRoot.addEventListener("touchmove", handleTouchMove, { passive: false });
    pageRoot.addEventListener("touchend", handleTouchEndOrCancel, { passive: true });
    pageRoot.addEventListener("touchcancel", handleTouchEndOrCancel, { passive: true });
    pageRoot.addEventListener("wheel", handleWheel, { passive: false });

    return () => {
      cancelMobileScrollAnimation();
      restoreMobileSnapStyles(content);
      content.scrollLeft = 0;
      content.removeEventListener("scroll", syncActiveSectionFromScroll);
      pageRoot.removeEventListener("touchstart", handleTouchStart);
      pageRoot.removeEventListener("touchmove", handleTouchMove);
      pageRoot.removeEventListener("touchend", handleTouchEndOrCancel);
      pageRoot.removeEventListener("touchcancel", handleTouchEndOrCancel);
      pageRoot.removeEventListener("wheel", handleWheel);
    };
  }, [animateToMobileSection, cancelMobileScrollAnimation, isMobile, restoreMobileSnapStyles]);

  const handleNavClick = (event: MouseEvent<HTMLAnchorElement>, sectionId: SectionId) => {
    event.preventDefault();

    if (isMobile) {
      const targetIndex = sections.findIndex((section) => section.id === sectionId);
      if (targetIndex !== -1) {
        animateToMobileSection(targetIndex);
      }
      return;
    }

    const target = document.getElementById(sectionId);
    if (!target) {
      return;
    }

    target.scrollIntoView({
      behavior: "smooth",
      block: "start",
    });
  };

  return (
    <div className={`page-root${isPageReady ? " is-ready" : ""}`} ref={pageRootRef}>
      <div className="page-background" aria-hidden="true">
        <LivingAsciiBackground onReady={handleBackgroundReady} />
      </div>
      <div className="page-background-scrim" aria-hidden="true" />

      <div className="layout-shell">
        <aside className="sidebar">
          <div className="sidebar-inner">
            <div className="sidebar-copy">
              <h1>{profile.sidebar.name}</h1>
              <p className="sidebar-intro">{profile.sidebar.tagline}</p>
            </div>

            <nav className="sidebar-nav" aria-label="Section navigation">
              {sections.map((section) => (
                <a
                  href={`#${section.id}`}
                  key={section.id}
                  className={activeSection === section.id ? "is-active" : ""}
                  aria-label={section.label}
                  onClick={(event) => handleNavClick(event, section.id)}
                >
                  <span className="nav-label">{section.label}</span>
                </a>
              ))}
            </nav>
          </div>
        </aside>

        <main className="content" ref={contentRef}>
          <section className="content-section" id="about">
            <p className="section-label">About</p>
            <div className="rich-copy">
              {profile.about.map((paragraph) => (
                <p key={paragraph}>{paragraph}</p>
              ))}
            </div>
          </section>

          <section className="content-section" id="internship">
            <p className="section-label">Internship</p>
            <div className="timeline-list">
              {profile.internships.map((entry) => (
                <article className="timeline-item" key={`${entry.company}-${entry.period}`}>
                  <div className="timeline-period">{entry.period}</div>
                  <div className="timeline-body">
                    <div className="internship-heading">
                      {entry.logo ? (
                        <img
                          className="company-logo"
                          src={entry.logo}
                          alt={`${entry.company} logo`}
                        />
                      ) : null}
                      <h2>{entry.company}</h2>
                    </div>
                    <p>{entry.role}</p>
                    <p>{entry.summary}</p>
                  </div>
                </article>
              ))}
            </div>
          </section>

          <section className="content-section" id="projects">
            <p className="section-label">Projects</p>
            <div className="timeline-list">
              {profile.projects.map((project) => (
                <article className="timeline-item project-item" key={project.name}>
                  <div className="timeline-period">{project.period}</div>
                  <div className="timeline-body">
                    <div className="project-heading">
                      <div className="project-title">
                        {project.logo ? (
                          <img
                            className="project-logo"
                            src={project.logo}
                            alt={`${project.name} logo`}
                          />
                        ) : null}
                        <h2>{project.name}</h2>
                      </div>
                      {project.link ? (
                        <a
                          className="project-cta"
                          href={project.link}
                          target="_blank"
                          rel="noreferrer"
                        >
                          点击体验
                        </a>
                      ) : null}
                    </div>
                    <p className="project-tagline">{project.tagline}</p>
                    <p>{project.summary}</p>
                    {project.highlights && project.highlights.length > 0 ? (
                      <ul className="project-highlights">
                        {project.highlights.map((item) => (
                          <li key={item}>{item}</li>
                        ))}
                      </ul>
                    ) : null}
                  </div>
                </article>
              ))}
            </div>
          </section>

          <section className="content-section" id="contact">
            <p className="section-label">Contact</p>
            <div className="contact-block">
              <p>{profile.contact.description}</p>
              <div className="contact-links">
                <a href={`mailto:${profile.contact.email}`} className="contact-link-item">
                  <span className="contact-icon" aria-hidden="true">
                    <svg viewBox="0 0 24 24" focusable="false">
                      <path
                        d="M4 6.5h16a1 1 0 0 1 1 1v9a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 16.5v-9a1 1 0 0 1 1-1Z"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="1.6"
                      />
                      <path
                        d="m4 8 8 6 8-6"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="1.6"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                      />
                    </svg>
                  </span>
                  <span>{profile.contact.email}</span>
                </a>
                <a
                  href={profile.contact.github.href}
                  target="_blank"
                  rel="noreferrer"
                  className="contact-link-item"
                >
                  <span className="contact-icon" aria-hidden="true">
                    <svg viewBox="0 0 24 24" focusable="false">
                      <path
                        d="M12 3.5a8.5 8.5 0 0 0-2.69 16.57c.42.08.58-.18.58-.41 0-.2-.01-.87-.01-1.57-2.13.39-2.68-.52-2.85-1-.1-.25-.51-1-.87-1.2-.29-.15-.7-.53-.01-.54.65-.01 1.11.59 1.27.84.74 1.24 1.93.89 2.4.68.07-.54.29-.89.52-1.09-1.89-.21-3.87-.95-3.87-4.2 0-.93.33-1.7.88-2.3-.09-.21-.38-1.08.08-2.24 0 0 .72-.23 2.36.88a8.2 8.2 0 0 1 4.3 0c1.64-1.12 2.36-.88 2.36-.88.46 1.16.17 2.03.08 2.24.55.6.88 1.37.88 2.3 0 3.26-1.99 3.99-3.88 4.2.3.26.57.77.57 1.56 0 1.12-.01 2.02-.01 2.3 0 .23.16.5.58.41A8.5 8.5 0 0 0 12 3.5Z"
                        fill="currentColor"
                      />
                    </svg>
                  </span>
                  <span>{profile.contact.github.label}</span>
                </a>
              </div>
              <div className="contact-link-item contact-meta">
                <span className="contact-icon" aria-hidden="true">
                  <svg viewBox="0 0 24 24" focusable="false">
                    <path
                      d="M12 20.4 4.9 13.8a4.7 4.7 0 0 1 6.6-6.7L12 7.6l.5-.5a4.7 4.7 0 0 1 6.6 6.7Z"
                      fill="currentColor"
                    />
                  </svg>
                </span>
                <span className="contact-meta-text">Made this page with love | ©2026 Qinkun W</span>
              </div>
            </div>
          </section>
        </main>
      </div>
    </div>
  );
}

export default App;
