import { AnimatePresence, motion } from 'motion/react';
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  Building2,
  CheckCircle2,
  Loader2,
  LogOut,
  Shield,
  ShieldCheck,
  User,
  Wrench,
} from 'lucide-react';
import { MagnificationDock } from './MagnificationDock';
import { RV_EASE } from './MotionPrimitives';
import type { UserProfile, UserRole } from '../types/roadvision';

export interface RoleLoginConfig {
  role: UserRole;
  slug: string;
  title: string;
  subtitle: string;
  orgLabel: string;
  accessNote: string;
  accentClass: string;
  buttonClass: string;
  icon: typeof User;
  capabilities: string[];
}

export const ROLE_LOGIN_CONFIGS: Record<UserRole, RoleLoginConfig> = {
  citizen: {
    role: 'citizen',
    slug: 'citizen',
    title: 'Citizen Login',
    subtitle: 'Report road hazards, monitor ward repairs, and confirm completed work in Bengaluru.',
    orgLabel: 'Public Civic Access · Bengaluru Residents',
    accessNote: 'Open registration for all residents via verified Google account.',
    accentClass: 'bg-[#030303] text-white border-b border-black/15',
    buttonClass: 'rv-btn-mint',
    icon: User,
    capabilities: [
      'Upload geo-tagged pothole, crack, or waterlogging photos & voice reports',
      'Track repair progress and receive status notifications for your ward',
      'Confirm nearby hazards and sign off on completed field repairs',
    ],
  },
  official: {
    role: 'official',
    slug: 'official',
    title: 'Government Official Login',
    subtitle: 'Municipal engineering command for complaint verification, priority scoring, and dispatch.',
    orgLabel: 'BBMP / Greater Bengaluru Authority Engineering',
    accessNote: 'Requires an account granted Official or Administrator permissions.',
    accentClass: 'bg-[#030303] text-white border-b border-black/15',
    buttonClass: 'rv-btn-mint',
    icon: Building2,
    capabilities: [
      'Audit AI vision classifications and override severity or priority scores',
      'Assign repair squads and optimize ward inspection routes',
      'Run SLA escalation sweeps across critical arterial corridors',
    ],
  },
  maintenance: {
    role: 'maintenance',
    slug: 'maintenance',
    title: 'Maintenance Crew Login',
    subtitle: 'Field repair team workspace for active work orders and before/after repair verification.',
    orgLabel: 'Field Operations & Rapid Patch Squads',
    accessNote: 'Requires an account granted Maintenance Crew or Administrator permissions.',
    accentClass: 'bg-[#030303] text-white border-b border-black/15',
    buttonClass: 'rv-btn-mint',
    icon: Wrench,
    capabilities: [
      'View dispatched road repairs sorted by corridor priority and GPS location',
      'Update squad availability status and field deployment coordinates',
      'Upload after-repair photographs for AI visual quality verification',
    ],
  },
  admin: {
    role: 'admin',
    slug: 'admin',
    title: 'System Administrator Login',
    subtitle: 'Platform governance, role assignment, department registry, and audit log oversight.',
    orgLabel: 'RoadVision AI Governance & Security',
    accessNote: 'Restricted to authorized Platform Administrators.',
    accentClass: 'bg-[#030303] text-white border-b border-black/15',
    buttonClass: 'rv-btn-mint',
    icon: Shield,
    capabilities: [
      'Assign Official, Maintenance, or Administrator roles to registered users',
      'Configure AI confidence thresholds, duplicate radius, and SLA rules',
      'Inspect system audit logs, department SLAs, and dataset exports',
    ],
  },
};

interface RoleLoginPagesProps {
  selectedRole: UserRole | null;
  onSelectRolePage: (role: UserRole | null) => void;
  onSignInForRole: (role: UserRole) => Promise<void>;
  onSwitchAccount: () => Promise<void>;
  onOpenAssignedPortal: () => void;
  signedInMismatchUser: UserProfile | null;
  authLoading: boolean;
  authError: string | null;
}

export function RoleLoginPages({
  selectedRole,
  onSelectRolePage,
  onSignInForRole,
  onSwitchAccount,
  onOpenAssignedPortal,
  signedInMismatchUser,
  authLoading,
  authError,
}: RoleLoginPagesProps) {
  return (
    <AnimatePresence mode="wait">
      {selectedRole ? (() => {
        const cfg = ROLE_LOGIN_CONFIGS[selectedRole];
        const Icon = cfg.icon;
        const otherRoles = (Object.keys(ROLE_LOGIN_CONFIGS) as UserRole[]).filter((r) => r !== selectedRole);

        return (
          <motion.section
            key={`role-${selectedRole}`}
            initial={{ opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -4 }}
            transition={{ duration: 0.18, ease: RV_EASE }}
            className="max-w-3xl mx-auto py-4 space-y-6"
          >
        <div className="flex items-center justify-between gap-4">
          <button
            type="button"
            onClick={() => onSelectRolePage(null)}
            className="inline-flex items-center gap-1.5 text-xs font-medium text-[#696969] hover:text-[#030303] transition-colors"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            All Role Login Portals
          </button>
          <span className="text-xs font-mono text-[#696969]">/login/{cfg.slug}</span>
        </div>

        <div className="bg-white border border-black/15 rounded-[12px] overflow-hidden">
          <div className={`px-7 py-6 ${cfg.accentClass} space-y-2.5`}>
            <div className="flex items-center gap-2.5">
              <div className="p-2 rounded-[6px] bg-white/10 border border-white/15">
                <Icon className="w-4 h-4 text-[#72E3AD]" />
              </div>
              <span className="text-[11px] font-mono uppercase tracking-[0.06em] text-[#72E3AD]">
                {cfg.orgLabel}
              </span>
            </div>
            <h1 className="font-display text-2xl font-medium tracking-[-0.02em] text-white">
              {cfg.title}
            </h1>
            <p className="text-sm text-[#CFCFCF] max-w-2xl leading-relaxed">{cfg.subtitle}</p>
          </div>

          <div className="p-7 space-y-6">
            <div className="space-y-2.5">
              <p className="text-[11px] font-mono font-medium text-[#696969] uppercase tracking-[0.06em]">
                Authorized Portal Capabilities
              </p>
              <ul className="space-y-2">
                {cfg.capabilities.map((cap) => (
                  <li key={cap} className="flex items-start gap-2.5 text-sm text-[#464646]">
                    <CheckCircle2 className="w-4 h-4 text-[#0A844E] shrink-0 mt-0.5" />
                    <span>{cap}</span>
                  </li>
                ))}
              </ul>
            </div>

            <div className="p-3.5 rounded-[8px] bg-[#FDFDFD] border border-black/12 flex items-start gap-2.5 text-xs text-[#464646]">
              <ShieldCheck className="w-4 h-4 text-[#0A844E] shrink-0 mt-0.5" />
              <span>{cfg.accessNote}</span>
            </div>

            {authError && (
              <div className="p-4 bg-[#FFF6F6] border border-[#DC2626]/25 rounded-[8px] space-y-3">
                <div className="flex items-start gap-2.5 text-xs text-[#991B1B]">
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-[#DC2626]" />
                  <span className="leading-relaxed">{authError}</span>
                </div>
                {signedInMismatchUser && (
                  <div className="flex flex-wrap items-center gap-2 pt-1">
                    <button
                      type="button"
                      onClick={onOpenAssignedPortal}
                      className="rv-btn-mint px-3 py-1.5 text-xs font-medium"
                    >
                      Open {ROLE_LOGIN_CONFIGS[signedInMismatchUser.role].title.replace(' Login', '')} Portal
                    </button>
                    <button
                      type="button"
                      onClick={onSwitchAccount}
                      className="rv-btn-outline inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium"
                    >
                      <LogOut className="w-3.5 h-3.5" />
                      Sign Out &amp; Use Another Account
                    </button>
                  </div>
                )}
              </div>
            )}

            <button
              type="button"
              onClick={() => onSignInForRole(selectedRole)}
              disabled={authLoading}
              className={`w-full inline-flex items-center justify-center gap-2.5 px-5 py-3 text-sm font-medium transition-colors disabled:opacity-60 ${cfg.buttonClass}`}
            >
              {authLoading ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <ShieldCheck className="w-4 h-4" />
              )}
              {authLoading
                ? `Signing in to ${cfg.title.replace(' Login', '')} Portal...`
                : `Sign in to ${cfg.title.replace(' Login', '')} Portal with Google`}
            </button>
          </div>
        </div>

        {/* Direct Links to Other Separate Role Login Pages */}
        <div className="bg-white border border-black/15 rounded-[12px] p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-xs font-medium text-[#464646]">
              Signing in with a different role? Choose your login page:
            </p>
            <span className="text-[11px] font-mono text-[#696969]">Quick Portal Dock</span>
          </div>
          <div className="pt-2 flex justify-center">
            <MagnificationDock
              items={(Object.keys(ROLE_LOGIN_CONFIGS) as UserRole[]).map((r) => {
                const roleCfg = ROLE_LOGIN_CONFIGS[r];
                const RoleIcon = roleCfg.icon;
                return {
                  icon: <RoleIcon size={18} />,
                  label: roleCfg.title,
                  active: r === selectedRole,
                  onClick: () => onSelectRolePage(r),
                };
              })}
              panelHeight={56}
              baseItemSize={42}
              magnification={58}
              distance={160}
              ariaLabel="Switch login role portal"
            />
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
            {otherRoles.map((r) => {
              const other = ROLE_LOGIN_CONFIGS[r];
              const OtherIcon = other.icon;
              return (
                <button
                  key={r}
                  type="button"
                  onClick={() => onSelectRolePage(r)}
                  className="flex items-center justify-between gap-2 p-3 bg-[#FDFDFD] border border-black/15 rounded-[8px] text-left hover:border-black/40 rv-card-interactive"
                >
                  <span className="flex items-center gap-2 text-xs font-medium text-[#030303]">
                    <OtherIcon className="w-4 h-4 text-[#0A844E] shrink-0" />
                    {other.title}
                  </span>
                  <ArrowRight className="w-3.5 h-3.5 text-[#696969] shrink-0" />
                </button>
              );
            })}
          </div>
        </div>
      </motion.section>
        );
      })() : (
      <motion.section
        key="role-directory"
        initial={{ opacity: 0, y: 6 }}
        animate={{ opacity: 1, y: 0 }}
        exit={{ opacity: 0, y: -4 }}
        transition={{ duration: 0.18, ease: RV_EASE }}
        className="max-w-5xl mx-auto py-4 space-y-6"
      >
      <div className="space-y-1.5">
        <p className="text-[11px] font-mono text-[#0A844E] font-medium uppercase tracking-[0.06em]">
          ROLE-BASED AUTHENTICATION
        </p>
        <h1 className="font-display text-2xl sm:text-3xl font-medium tracking-[-0.02em] text-[#030303]">
          Select Your Role Login Page
        </h1>
        <p className="text-sm text-[#696969] max-w-2xl">
          Each user category signs in through its dedicated authentication portal backed by Google Sign-In and Cloud Firestore role verification.
        </p>
      </div>

      {authError && (
        <div className="p-4 bg-[#FFF6F6] border border-[#DC2626]/25 rounded-[8px] flex items-start gap-2.5 text-xs text-[#991B1B]">
          <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-[#DC2626]" />
          <span>{authError}</span>
        </div>
      )}

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {(Object.keys(ROLE_LOGIN_CONFIGS) as UserRole[]).map((roleKey) => {
          const cfg = ROLE_LOGIN_CONFIGS[roleKey];
          const Icon = cfg.icon;
          return (
            <div
              key={roleKey}
              className="bg-white border border-black/15 rounded-[12px] overflow-hidden flex flex-col justify-between hover:border-black/35 rv-card-interactive"
            >
              <div>
                <div className="px-6 py-4 bg-[#FDFDFD] border-b border-black/12 flex items-center justify-between gap-3">
                  <div className="flex items-center gap-2.5">
                    <span className="w-8 h-8 rounded-[6px] bg-[#030303] text-[#72E3AD] flex items-center justify-center shrink-0">
                      <Icon className="w-4 h-4" />
                    </span>
                    <h2 className="font-display text-base font-medium text-[#030303]">{cfg.title}</h2>
                  </div>
                  <span className="text-[11px] font-mono text-[#696969]">/login/{cfg.slug}</span>
                </div>
                <div className="p-6 space-y-2.5">
                  <p className="text-[11px] font-mono uppercase tracking-[0.04em] text-[#0A844E]">
                    {cfg.orgLabel}
                  </p>
                  <p className="text-sm text-[#464646] leading-relaxed">{cfg.subtitle}</p>
                  <p className="text-xs text-[#696969]">{cfg.accessNote}</p>
                </div>
              </div>
              <div className="px-6 pb-6">
                <button
                  type="button"
                  onClick={() => onSelectRolePage(roleKey)}
                  className="rv-btn-mint w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 text-xs font-medium"
                >
                  Open {cfg.title}
                  <ArrowRight className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          );
        })}
      </div>
      </motion.section>
      )}
    </AnimatePresence>
  );
}
