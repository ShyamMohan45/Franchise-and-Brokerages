"use client";

import React, { useEffect, useRef, useState } from "react";
import { ChevronLeft, ChevronRight, LucideIcon } from "lucide-react";

export interface DashboardTabItem {
  id: string;
  label: string;
  icon?: LucideIcon;
  badge?: number;
  badgeTone?: "amber" | "blue" | "emerald";
}

interface DashboardTabsProps {
  tabs: DashboardTabItem[];
  activeTab: string;
  onChange: (tabId: string) => void;
  accent?: "blue" | "amber";
}

export function DashboardTabs({
  tabs,
  activeTab,
  onChange,
  accent = "blue",
}: DashboardTabsProps) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const tabButtonRefs = useRef<Record<string, HTMLButtonElement | null>>({});
  const [canScrollLeft, setCanScrollLeft] = useState(false);
  const [canScrollRight, setCanScrollRight] = useState(false);

  const updateScrollState = () => {
    const el = scrollRef.current;
    if (!el) return;
    setCanScrollLeft(el.scrollLeft > 4);
    setCanScrollRight(el.scrollLeft + el.clientWidth < el.scrollWidth - 4);
  };

  useEffect(() => {
    updateScrollState();
    const el = scrollRef.current;
    if (!el) return;

    const handleResize = () => updateScrollState();
    window.addEventListener("resize", handleResize);

    let observer: ResizeObserver | null = null;
    if (typeof ResizeObserver !== "undefined") {
      observer = new ResizeObserver(updateScrollState);
      observer.observe(el);
    }

    return () => {
      window.removeEventListener("resize", handleResize);
      observer?.disconnect();
    };
  }, [tabs]);

  useEffect(() => {
    const activeBtn = tabButtonRefs.current[activeTab];
    if (activeBtn) {
      activeBtn.scrollIntoView({ behavior: "smooth", inline: "nearest", block: "nearest" });
    }
  }, [activeTab]);

  const scrollTabs = (direction: "left" | "right") => {
    const el = scrollRef.current;
    if (!el) return;
    const distance = Math.max(200, Math.round(el.clientWidth * 0.65));
    el.scrollBy({ left: direction === "left" ? -distance : distance, behavior: "smooth" });
  };

  const activeClasses =
    accent === "amber"
      ? "border-amber-500 text-amber-600 dark:text-amber-400 bg-amber-50/70 dark:bg-amber-950/30 rounded-t-lg"
      : "border-blue-600 text-blue-600 dark:text-blue-400 bg-blue-50/70 dark:bg-blue-950/30 rounded-t-lg";

  return (
    <div className="relative flex items-center border-b border-slate-200 dark:border-slate-800 gap-1">
      {canScrollLeft && (
        <button
          type="button"
          onClick={() => scrollTabs("left")}
          aria-label="Scroll tabs left"
          className="shrink-0 z-10 inline-flex items-center justify-center w-8 h-8 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 shadow-sm hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors"
        >
          <ChevronLeft className="w-4 h-4" />
        </button>
      )}

      <div
        ref={scrollRef}
        onScroll={updateScrollState}
        className="flex-1 flex items-center overflow-x-auto gap-1.5 text-xs font-semibold [&::-webkit-scrollbar]:hidden"
        style={{ scrollbarWidth: "none" }}
      >
        {tabs.map((tab) => {
          const Icon = tab.icon;
          const isActive = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              ref={(node) => {
                tabButtonRefs.current[tab.id] = node;
              }}
              type="button"
              onClick={() => onChange(tab.id)}
              className={`flex items-center gap-2 py-3 px-3.5 border-b-2 transition-all whitespace-nowrap shrink-0 ${
                isActive
                  ? activeClasses
                  : "border-transparent text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white hover:bg-slate-50/80 dark:hover:bg-slate-800/40 rounded-t-lg"
              }`}
            >
              {Icon && <Icon className="w-4 h-4 shrink-0" />}
              <span>{tab.label}</span>
              {typeof tab.badge === "number" && tab.badge > 0 && (
                <span
                  className={`px-1.5 py-0.5 rounded-full text-[10px] font-bold ${
                    tab.badgeTone === "amber"
                      ? "bg-amber-100 text-amber-800 border border-amber-200"
                      : tab.badgeTone === "emerald"
                      ? "bg-emerald-100 text-emerald-800 border border-emerald-200"
                      : "bg-blue-100 text-blue-800 border border-blue-200"
                  }`}
                >
                  {tab.badge}
                </span>
              )}
            </button>
          );
        })}
      </div>

      {canScrollRight && (
        <button
          type="button"
          onClick={() => scrollTabs("right")}
          aria-label="Scroll tabs right"
          className="shrink-0 z-10 inline-flex items-center justify-center w-8 h-8 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 shadow-sm hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors"
        >
          <ChevronRight className="w-4 h-4" />
        </button>
      )}
    </div>
  );
}
