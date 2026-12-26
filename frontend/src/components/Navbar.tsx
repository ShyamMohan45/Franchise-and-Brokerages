"use client";

import React, { useState, useEffect } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  Building2,
  ChevronDown,
  Menu,
  X,
  Calculator,
  Compass,
  ShieldCheck,
  ArrowRight,
  LogOut,
  CreditCard,
  User as UserIcon,
  Settings,
  Lock,
  CheckCircle2,
  AlertTriangle,
} from "lucide-react";
import { useAuth } from "@/providers/AuthProvider";
import { ThemeToggle } from "./ThemeToggle";
import { NotificationBell } from "./notifications/NotificationBell";

export function Navbar() {
  const [scrolled, setScrolled] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [solutionsOpen, setSolutionsOpen] = useState(false);
  const [profileMenuOpen, setProfileMenuOpen] = useState(false);
  const pathname = usePathname();
  const { user, logout } = useAuth();

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setProfileMenuOpen(false);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  useEffect(() => {
    const handleScroll = () => {
      setScrolled(window.scrollY > 10);
    };
    window.addEventListener("scroll", handleScroll);
    return () => window.removeEventListener("scroll", handleScroll);
  }, []);

  const getDashboardUrl = () => {
    if (!user) return "/login";
    switch (user.role) {
      case "business_owner":
        return "/dashboard/business";
      case "investor":
        return "/dashboard/investor";
      case "broker":
        return "/dashboard/brokerage";
      case "admin":
      case "super_admin":
        return "/dashboard/admin";
      default:
        return "/dashboard/investor";
    }
  };

  const navLinks = [
    { label: "Franchises", href: "/franchises" },
    { label: "For Investors", href: "/for-investors" },
    { label: "For Franchisors", href: "/for-businesses" },
    { label: "Compare Models", href: "/compare" },
    { label: "Advisory Services", href: "/services" },
    { label: "Contact Us", href: "/contact" },
  ];

  return (
    <header
      className={`sticky top-0 z-50 transition-all duration-200 ${
        scrolled
          ? "bg-white/95 dark:bg-[#050505]/95 backdrop-blur-md border-b border-[#E7ECF2] dark:border-[#262626] shadow-[0_2px_12px_rgba(20,36,58,0.03)] dark:shadow-[0_4px_24px_rgba(0,0,0,0.85)]"
          : "bg-white dark:bg-[#050505] border-b border-[#E7ECF2] dark:border-[#262626]"
      }`}
    >
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        <div className="flex items-center justify-between h-20">
          {/* Logo on the Left */}
          <Link href="/" className="flex items-center gap-2.5 group shrink-0">
            <div className="w-9 h-9 rounded-xl bg-[#14243A] dark:bg-[#101010] flex items-center justify-center text-white shadow-sm group-hover:bg-[#3563FF] dark:group-hover:bg-[#3563FF] transition-colors duration-200 border border-transparent dark:border-[#262626]">
              <Building2 className="w-5 h-5 text-white" />
            </div>
            <div className="flex flex-col">
              <span className="text-lg xl:text-xl font-bold tracking-tight text-[#14243A] dark:text-[#FFFFFF] whitespace-nowrap">
                Franchise<span className="text-[#3563FF]">Bridge</span>
              </span>
              <span className="text-[10px] tracking-wider uppercase font-semibold text-[#64748B] dark:text-[#A3A3A3] -mt-0.5 whitespace-nowrap">
                Expansion Brokerage
              </span>
            </div>
          </Link>

          {/* Navigation Links in Center */}
          <nav className="hidden lg:flex items-center gap-0.5 xl:gap-1">
            {navLinks.map((link) => {
              const isActive = pathname === link.href;
              return (
                <Link
                  key={link.href}
                  href={link.href}
                  className={`px-2.5 xl:px-3 py-2 text-[13px] font-medium rounded-lg transition-colors whitespace-nowrap ${
                    isActive
                      ? "text-[#3563FF] font-semibold bg-[#EFF4FF] dark:bg-[#171717]"
                      : "text-[#64748B] dark:text-[#A3A3A3] hover:text-[#14243A] dark:hover:text-[#FFFFFF] hover:bg-[#F8FAFC] dark:hover:bg-[#171717]"
                  }`}
                >
                  {link.label}
                </Link>
              );
            })}

            {/* Platform Tools Dropdown */}
            <div
              className="relative"
              onMouseEnter={() => setSolutionsOpen(true)}
              onMouseLeave={() => setSolutionsOpen(false)}
            >
              <button
                className={`flex items-center gap-1 px-2.5 xl:px-3 py-2 text-[13px] font-medium rounded-lg transition-colors whitespace-nowrap ${
                  solutionsOpen
                    ? "text-[#14243A] dark:text-[#FFFFFF] bg-[#F8FAFC] dark:bg-[#171717]"
                    : "text-[#64748B] dark:text-[#A3A3A3] hover:text-[#14243A] dark:hover:text-[#FFFFFF] hover:bg-[#F8FAFC] dark:hover:bg-[#171717]"
                }`}
              >
                Intelligence & Tools
                <ChevronDown
                  className={`w-3.5 h-3.5 transition-transform duration-200 ${
                    solutionsOpen ? "rotate-180 text-[#3563FF]" : "text-[#64748B] dark:text-[#A3A3A3]"
                  }`}
                />
              </button>

              {solutionsOpen && (
                <div className="absolute top-full left-0 w-80 bg-white dark:bg-[#101010] border border-[#E7ECF2] dark:border-[#262626] rounded-xl shadow-dropdown dark:shadow-[0_16px_40px_-8px_rgba(0,0,0,0.9)] p-2 mt-1 z-50 animate-in fade-in slide-in-from-top-1">
                  <div className="px-3 py-2 text-[11px] font-bold uppercase tracking-wider text-[#64748B] dark:text-[#A3A3A3]">
                    Specialized Tools
                  </div>
                  <Link
                    href="/calculator"
                    className="flex items-center gap-3 p-2.5 rounded-lg hover:bg-[#F8FAFC] dark:hover:bg-[#202020] transition-colors group"
                  >
                    <div className="p-2 rounded-lg bg-[#EFF4FF] dark:bg-[#171717] text-[#3563FF]">
                      <Calculator className="w-4 h-4" />
                    </div>
                    <div>
                      <div className="text-xs font-semibold text-[#14243A] dark:text-[#FFFFFF] group-hover:text-[#3563FF]">
                        Capex & ROI Estimator
                      </div>
                      <div className="text-[11px] text-[#64748B] dark:text-[#A3A3A3]">
                        Simulate setup costs and break-even timelines
                      </div>
                    </div>
                  </Link>

                  <Link
                    href="/location-intelligence"
                    className="flex items-center gap-3 p-2.5 rounded-lg hover:bg-[#F8FAFC] dark:hover:bg-[#202020] transition-colors group"
                  >
                    <div className="p-2 rounded-lg bg-[#E6F7F5] dark:bg-[#0A2520] text-[#159D8B] dark:text-[#2DD4BF]">
                      <Compass className="w-4 h-4" />
                    </div>
                    <div>
                      <div className="text-xs font-semibold text-[#14243A] dark:text-[#FFFFFF] group-hover:text-[#159D8B] dark:group-hover:text-[#2DD4BF]">
                        Location Intelligence
                      </div>
                      <div className="text-[11px] text-[#64748B] dark:text-[#A3A3A3]">
                        Tier-1, 2 & 3 catchment demographic analysis
                      </div>
                    </div>
                  </Link>

                  <Link
                    href="/deal-room"
                    className="flex items-center gap-3 p-2.5 rounded-lg hover:bg-[#F8FAFC] dark:hover:bg-[#202020] transition-colors group"
                  >
                    <div className="p-2 rounded-lg bg-indigo-50 dark:bg-[#171717] text-indigo-600 dark:text-[#3563FF]">
                      <ShieldCheck className="w-4 h-4" />
                    </div>
                    <div>
                      <div className="text-xs font-semibold text-[#14243A] dark:text-[#FFFFFF] group-hover:text-indigo-600 dark:group-hover:text-[#3563FF]">
                        Digital Deal Rooms
                      </div>
                      <div className="text-[11px] text-[#64748B] dark:text-[#A3A3A3]">
                        Encrypted FDD, NDA e-sign & due diligence vault
                      </div>
                    </div>
                  </Link>

                  <Link
                    href="/payments"
                    className="flex items-center gap-3 p-2.5 rounded-lg hover:bg-[#F8FAFC] dark:hover:bg-[#202020] transition-colors group"
                  >
                    <div className="p-2 rounded-lg bg-amber-50 dark:bg-[#171717] text-amber-600 dark:text-amber-400">
                      <CreditCard className="w-4 h-4" />
                    </div>
                    <div>
                      <div className="text-xs font-semibold text-[#14243A] dark:text-[#FFFFFF] group-hover:text-[#3563FF]">
                        Pricing &amp; Payment Gateway
                      </div>
                      <div className="text-[11px] text-[#64748B] dark:text-[#A3A3A3]">
                        Razorpay plans, featured boosts &amp; billing
                      </div>
                    </div>
                  </Link>
                </div>
              )}
            </div>
          </nav>

          {/* Right Action Section: ThemeToggle + Auth */}
          <div className="hidden lg:flex items-center gap-2.5 shrink-0">
            <ThemeToggle variant="segmented" />

            {user ? (
              <div className="flex items-center gap-2.5 pl-2 border-l border-[#E7ECF2] dark:border-[#222222]">
                <NotificationBell />
                <Link
                  href={getDashboardUrl()}
                  className="btn-primary py-2 px-3.5 text-xs font-semibold whitespace-nowrap"
                >
                  Dashboard
                </Link>
                <div className="relative pl-2 border-l border-[#E7ECF2] dark:border-[#222222]">
                  <button
                    type="button"
                    onClick={() => setProfileMenuOpen((v) => !v)}
                    aria-expanded={profileMenuOpen}
                    aria-label="Account menu"
                    className="flex items-center gap-2 px-2.5 py-1.5 rounded-lg hover:bg-[#F8FAFC] dark:hover:bg-[#171717] transition-colors"
                  >
                    <div className="w-7 h-7 rounded-full bg-[#EFF4FF] dark:bg-[#171717] text-[#3563FF] flex items-center justify-center text-xs font-bold">
                      {(user.fullName || user.name || user.email || "U").charAt(0).toUpperCase()}
                    </div>
                    <span className="text-xs text-[#14243A] dark:text-white font-semibold hidden xl:inline whitespace-nowrap max-w-[130px] truncate">
                      {user.fullName || user.name || user.email}
                    </span>
                    {user.emailVerified === false && (
                      <span
                        title="Email unverified"
                        className="w-2 h-2 rounded-full bg-amber-500 shrink-0"
                      />
                    )}
                    <ChevronDown className="w-3.5 h-3.5 text-[#64748B]" />
                  </button>

                  {profileMenuOpen && (
                    <>
                      <div
                        className="fixed inset-0 z-40"
                        onClick={() => setProfileMenuOpen(false)}
                      />
                      <div className="absolute right-0 top-full mt-2 w-64 bg-white dark:bg-[#101010] border border-[#E7ECF2] dark:border-[#262626] rounded-xl shadow-dropdown p-2 z-50 space-y-1">
                        <div className="px-3 py-2 border-b border-[#E7ECF2] dark:border-[#262626]">
                          <div className="text-xs font-bold text-[#14243A] dark:text-white truncate">
                            {user.fullName || user.name || user.email}
                          </div>
                          <div className="text-[11px] text-[#64748B] truncate">{user.email}</div>
                          <div className="mt-1.5">
                            {user.emailVerified === false ? (
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-amber-100 text-amber-800 text-[10px] font-bold">
                                <AlertTriangle className="w-3 h-3" />
                                Email Unverified
                              </span>
                            ) : (
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 text-[10px] font-bold">
                                <CheckCircle2 className="w-3 h-3" />
                                Email Verified
                              </span>
                            )}
                          </div>
                        </div>

                        <Link
                          href="/account"
                          onClick={() => setProfileMenuOpen(false)}
                          className="flex items-center gap-2.5 px-3 py-2 rounded-lg text-xs font-medium text-[#14243A] dark:text-white hover:bg-[#F8FAFC] dark:hover:bg-[#171717]"
                        >
                          <UserIcon className="w-3.5 h-3.5 text-[#3563FF]" />
                          My Profile
                        </Link>
                        <Link
                          href="/account?tab=settings"
                          onClick={() => setProfileMenuOpen(false)}
                          className="flex items-center justify-between px-3 py-2 rounded-lg text-xs font-medium text-[#14243A] dark:text-white hover:bg-[#F8FAFC] dark:hover:bg-[#171717]"
                        >
                          <span className="flex items-center gap-2.5">
                            <Settings className="w-3.5 h-3.5 text-[#3563FF]" />
                            Account Settings
                          </span>
                          {user.emailVerified === false && (
                            <span className="text-[10px] font-bold text-amber-700 bg-amber-100 px-1.5 py-0.5 rounded">
                              Verify
                            </span>
                          )}
                        </Link>
                        <Link
                          href="/account?tab=password"
                          onClick={() => setProfileMenuOpen(false)}
                          className="flex items-center gap-2.5 px-3 py-2 rounded-lg text-xs font-medium text-[#14243A] dark:text-white hover:bg-[#F8FAFC] dark:hover:bg-[#171717]"
                        >
                          <Lock className="w-3.5 h-3.5 text-[#3563FF]" />
                          Change Password
                        </Link>
                        <button
                          type="button"
                          onClick={() => {
                            setProfileMenuOpen(false);
                            void logout();
                          }}
                          className="w-full flex items-center gap-2.5 px-3 py-2 rounded-lg text-xs font-semibold text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/30"
                        >
                          <LogOut className="w-3.5 h-3.5" />
                          Logout
                        </button>
                      </div>
                    </>
                  )}
                </div>
              </div>
            ) : (
              <div className="flex items-center gap-2 pl-2 border-l border-[#E7ECF2] dark:border-[#222222]">
                <Link
                  href="/login"
                  className="px-3 py-2 text-[13px] font-semibold text-[#14243A] dark:text-[#FFFFFF] hover:text-[#3563FF] transition-colors whitespace-nowrap"
                >
                  Log In
                </Link>
                <Link
                  href="/for-businesses"
                  className="btn-primary py-2 px-3.5 text-xs font-semibold whitespace-nowrap"
                >
                  Get Started
                  <ArrowRight className="w-3.5 h-3.5" />
                </Link>
              </div>
            )}
          </div>

          {/* Mobile Right Bar: NotificationBell + ThemeToggle + Hamburger */}
          <div className="flex lg:hidden items-center gap-2">
            {user && <NotificationBell />}
            <ThemeToggle variant="compact" />
            <button
              onClick={() => setMobileMenuOpen(!mobileMenuOpen)}
              className="p-2 text-[#14243A] dark:text-[#FFFFFF] hover:bg-[#F8FAFC] dark:hover:bg-[#171717] rounded-lg transition-colors"
              aria-label="Toggle menu"
            >
              {mobileMenuOpen ? <X className="w-6 h-6" /> : <Menu className="w-6 h-6" />}
            </button>
          </div>
        </div>
      </div>

      {/* Mobile Menu Dropdown */}
      {mobileMenuOpen && (
        <div className="lg:hidden border-t border-[#E7ECF2] dark:border-[#262626] bg-white dark:bg-[#090909] px-4 pt-3 pb-6 space-y-2 shadow-lg animate-in slide-in-from-top-2">
          {navLinks.map((link) => (
            <Link
              key={link.href}
              href={link.href}
              onClick={() => setMobileMenuOpen(false)}
              className={`block px-3 py-2.5 rounded-lg text-sm font-medium ${
                pathname === link.href
                  ? "bg-[#EFF4FF] dark:bg-[#171717] text-[#3563FF] font-semibold"
                  : "text-[#14243A] dark:text-[#FFFFFF] hover:bg-[#F8FAFC] dark:hover:bg-[#171717]"
              }`}
            >
              {link.label}
            </Link>
          ))}

          <div className="pt-2 pb-1 border-t border-[#E7ECF2] dark:border-[#222222] mt-2">
            <div className="px-3 py-1 text-xs font-semibold text-[#64748B] dark:text-[#A3A3A3] uppercase tracking-wider">
              Specialized Tools
            </div>
            <Link
              href="/calculator"
              onClick={() => setMobileMenuOpen(false)}
              className="block px-3 py-2 text-sm text-[#14243A] dark:text-[#FFFFFF] hover:bg-[#F8FAFC] dark:hover:bg-[#171717] rounded-lg"
            >
              Capex & ROI Estimator
            </Link>
            <Link
              href="/location-intelligence"
              onClick={() => setMobileMenuOpen(false)}
              className="block px-3 py-2 text-sm text-[#14243A] dark:text-[#FFFFFF] hover:bg-[#F8FAFC] dark:hover:bg-[#171717] rounded-lg"
            >
              Location Intelligence
            </Link>
            <Link
              href="/deal-room"
              onClick={() => setMobileMenuOpen(false)}
              className="block px-3 py-2 text-sm text-[#14243A] dark:text-[#FFFFFF] hover:bg-[#F8FAFC] dark:hover:bg-[#171717] rounded-lg"
            >
              Digital Deal Rooms
            </Link>
            <Link
              href="/payments"
              onClick={() => setMobileMenuOpen(false)}
              className="block px-3 py-2 text-sm text-[#14243A] dark:text-[#FFFFFF] hover:bg-[#F8FAFC] dark:hover:bg-[#171717] rounded-lg"
            >
              Pricing &amp; Payment Gateway
            </Link>
          </div>

          <div className="flex items-center justify-between px-3 py-2.5 border-t border-[#E7ECF2] dark:border-[#222222] mt-2">
            <span className="text-xs font-semibold text-[#64748B] dark:text-[#A3A3A3] uppercase tracking-wider">
              Theme Mode
            </span>
            <ThemeToggle variant="segmented" />
          </div>

          <div className="pt-3 border-t border-[#E7ECF2] dark:border-[#222222] flex flex-col gap-2">
            {user ? (
              <>
                <Link
                  href={getDashboardUrl()}
                  onClick={() => setMobileMenuOpen(false)}
                  className="btn-primary w-full text-center py-2.5"
                >
                  Go to Dashboard
                </Link>
                <Link
                  href="/account"
                  onClick={() => setMobileMenuOpen(false)}
                  className="btn-secondary w-full text-center py-2 text-xs"
                >
                  Profile &amp; Account Settings {user.emailVerified === false ? "(Verify Email)" : ""}
                </Link>
                <button
                  onClick={() => {
                    logout();
                    setMobileMenuOpen(false);
                  }}
                  className="btn-secondary w-full text-center py-2 text-xs"
                >
                  Log Out
                </button>
              </>
            ) : (
              <>
                <Link
                  href="/login"
                  onClick={() => setMobileMenuOpen(false)}
                  className="btn-secondary w-full text-center py-2.5"
                >
                  Log In
                </Link>
                <Link
                  href="/for-businesses"
                  onClick={() => setMobileMenuOpen(false)}
                  className="btn-primary w-full text-center py-2.5"
                >
                  Get Started
                </Link>
              </>
            )}
          </div>
        </div>
      )}
    </header>
  );
}
