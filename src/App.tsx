import {
  BarChart3,
  Camera,
  FileSpreadsheet,
  Link2,
  LogOut,
  Menu,
  Radio,
  SlidersHorizontal,
  Users,
  X,
} from 'lucide-react';
import { useEffect, useState } from 'react';
import { AttendanceLinksView } from './components/AttendanceLinksView';
import { DashboardView } from './components/DashboardView';
import { EmployeesView } from './components/EmployeesView';
import { ErrorBoundary } from './components/ErrorBoundary';
import { FaceKioskView } from './components/FaceKioskView';
import { MonthlyReportsView } from './components/MonthlyReportsView';
import { PolicySettingsView } from './components/PolicySettingsView';
import { RemoteKioskPage } from './components/RemoteKioskPage';
import { SharedAttendanceView } from './components/SharedAttendanceView';
import { SignInScreen } from './components/SignInScreen';
import { AuthProvider, useAuth } from './context/AuthContext';
import { useAttendanceData } from './hooks/useAttendanceData';
import { getSharedTokenFromLocation } from './lib/shareUrl';

type NavTab =
  | 'dashboard'
  | 'kiosk'
  | 'shared-attendance'
  | 'links'
  | 'employees'
  | 'reports'
  | 'policy';

const NAV_ITEMS: Array<{
  id: NavTab;
  label: string;
  breadcrumb: string;
  icon: typeof BarChart3;
}> = [
  {
    id: 'dashboard',
    label: 'Dashboard',
    breadcrumb: 'Real-Time Analytics',
    icon: BarChart3,
  },
  {
    id: 'kiosk',
    label: 'Face Kiosk',
    breadcrumb: 'Facial Recognition Terminal',
    icon: Camera,
  },
  {
    id: 'shared-attendance',
    label: 'Shared Attendance',
    breadcrumb: 'Live Shared Attendance Stream',
    icon: Radio,
  },
  {
    id: 'links',
    label: 'Attendance Links',
    breadcrumb: 'Public Shareable Links',
    icon: Link2,
  },
  {
    id: 'employees',
    label: 'Employees',
    breadcrumb: 'Directory & Face Enrollment',
    icon: Users,
  },
  {
    id: 'reports',
    label: 'Monthly Reports',
    breadcrumb: 'Monthly Reports & Export',
    icon: FileSpreadsheet,
  },
  {
    id: 'policy',
    label: 'Policy',
    breadcrumb: 'Shift & Biometric Policy',
    icon: SlidersHorizontal,
  },
];

function WorkspaceShell() {
  const { authReady, user, signOut } = useAuth();
  const {
    employees,
    logs,
    kioskLinks,
    remotePunches,
    meta,
    loading,
    seeding,
    seedProgress,
    syncError,
    runSeedWorkspace,
    enrollEmployee,
    updateEmployee,
    removeEmployee,
    recordAttendanceScan,
    saveWorkspaceMeta,
    createKioskLink,
    toggleKioskLinkActive,
    toggleKioskLinkShared,
    toggleKioskLinkEnroll,
    syncKioskLinkProfiles,
    deleteKioskLink,
  } = useAttendanceData();

  const [activeTab, setActiveTab] = useState<NavTab>('dashboard');
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [clockText, setClockText] = useState(() =>
    new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })
  );

  useEffect(() => {
    const timer = window.setInterval(() => {
      setClockText(
        new Date().toLocaleTimeString([], {
          hour: '2-digit',
          minute: '2-digit',
          second: '2-digit',
        })
      );
    }, 1000);
    return () => window.clearInterval(timer);
  }, []);

  if (!authReady) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center p-6">
        <p className="text-sm font-medium text-slate-600">Loading workspace...</p>
      </div>
    );
  }

  if (!user) {
    return <SignInScreen />;
  }

  const currentNav = NAV_ITEMS.find((n) => n.id === activeTab) ?? NAV_ITEMS[0];

  const handleSelectNav = (id: NavTab) => {
    setActiveTab(id);
    setMobileNavOpen(false);
  };

  return (
    <div className="min-h-screen bg-slate-50 flex">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:flex lg:w-64 lg:flex-col lg:fixed lg:inset-y-0 bg-white border-r border-slate-200">
        <div className="h-16 px-6 flex items-center border-b border-slate-200">
          <span className="text-base font-bold tracking-tight text-slate-900 font-display whitespace-nowrap shrink-0">
            Meridian Attend
          </span>
        </div>

        <nav className="flex-1 px-3 py-5 space-y-1">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => handleSelectNav(item.id)}
                className={`w-full flex items-center gap-3 px-3.5 py-2.5 text-sm font-medium rounded-lg transition-colors cursor-pointer whitespace-nowrap ${
                  active
                    ? 'bg-blue-50 text-blue-800 font-semibold'
                    : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
                }`}
              >
                <Icon className={`w-4 h-4 shrink-0 ${active ? 'text-blue-700' : 'text-slate-400'}`} />
                <span>{item.label}</span>
              </button>
            );
          })}
        </nav>

        <div className="p-4 border-t border-slate-200 space-y-3">
          <div className="px-2">
            <p className="text-xs font-semibold text-slate-900 truncate">
              {user.displayName || 'Workspace Admin'}
            </p>
            <p className="text-[11px] text-slate-500 truncate">{user.email}</p>
          </div>
          <button
            type="button"
            onClick={() => void signOut()}
            className="w-full flex items-center gap-2 px-3 py-2 text-xs font-medium text-slate-600 hover:text-slate-900 hover:bg-slate-100 rounded-lg transition-colors cursor-pointer"
          >
            <LogOut className="w-3.5 h-3.5" />
            <span>Sign out</span>
          </button>
        </div>
      </aside>

      {/* Mobile Drawer */}
      {mobileNavOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div
            className="fixed inset-0 bg-slate-950/40"
            onClick={() => setMobileNavOpen(false)}
          />
          <aside className="relative w-64 max-w-full bg-white h-full flex flex-col border-r border-slate-200 z-10">
            <div className="h-16 px-5 flex items-center justify-between border-b border-slate-200">
              <span className="text-base font-bold text-slate-900 font-display">
                Meridian Attend
              </span>
              <button
                type="button"
                onClick={() => setMobileNavOpen(false)}
                className="p-1.5 text-slate-500 hover:text-slate-900"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <nav className="flex-1 p-3 space-y-1">
              {NAV_ITEMS.map((item) => {
                const Icon = item.icon;
                const active = activeTab === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => handleSelectNav(item.id)}
                    className={`w-full flex items-center gap-3 px-3.5 py-2.5 text-sm font-medium rounded-lg cursor-pointer ${
                      active
                        ? 'bg-blue-50 text-blue-800 font-semibold'
                        : 'text-slate-600 hover:bg-slate-100'
                    }`}
                  >
                    <Icon className="w-4 h-4 shrink-0" />
                    <span>{item.label}</span>
                  </button>
                );
              })}
            </nav>
            <div className="p-4 border-t border-slate-200">
              <button
                type="button"
                onClick={() => void signOut()}
                className="w-full flex items-center gap-2 px-3 py-2 text-xs font-medium text-slate-600 hover:bg-slate-100 rounded-lg"
              >
                <LogOut className="w-3.5 h-3.5" />
                <span>Sign out</span>
              </button>
            </div>
          </aside>
        </div>
      )}

      {/* Main Content Area */}
      <div className="flex-1 lg:pl-64 flex flex-col min-w-0">
        <header className="h-16 bg-white border-b border-slate-200 px-4 sm:px-8 flex items-center justify-between gap-4 sticky top-0 z-30">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileNavOpen(true)}
              className="lg:hidden p-2 -ml-2 text-slate-600 hover:text-slate-900"
              aria-label="Open navigation"
            >
              <Menu className="w-5 h-5" />
            </button>
            <div className="flex items-center gap-2 text-sm min-w-0">
              <span className="text-slate-500 truncate hidden sm:inline">
                {meta.companyName}
              </span>
              <span className="text-slate-300 hidden sm:inline">/</span>
              <h1 className="font-semibold text-slate-900 truncate">
                {currentNav.breadcrumb}
              </h1>
            </div>
          </div>

          <div className="flex items-center gap-4 shrink-0">
            <span className="hidden md:inline text-xs font-mono tabular-nums text-slate-500">
              {clockText}
            </span>
            {activeTab !== 'kiosk' ? (
              <button
                type="button"
                onClick={() => setActiveTab('kiosk')}
                className="flex items-center gap-2 px-4 py-2 bg-blue-700 hover:bg-blue-800 text-white text-xs font-semibold rounded-lg transition-colors cursor-pointer whitespace-nowrap shrink-0"
              >
                <Camera className="w-3.5 h-3.5" />
                Open Face Kiosk
              </button>
            ) : (
              <button
                type="button"
                onClick={() => setActiveTab('reports')}
                className="flex items-center gap-2 px-4 py-2 bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold rounded-lg transition-colors cursor-pointer whitespace-nowrap shrink-0"
              >
                <FileSpreadsheet className="w-3.5 h-3.5" />
                Monthly Reports
              </button>
            )}
          </div>
        </header>

        <main className="flex-1 p-4 sm:p-6 lg:p-8 max-w-[1440px] w-full mx-auto">
          {syncError && (
            <div className="mb-6 p-4 bg-red-50 border border-red-200 rounded-xl text-xs text-red-700">
              Database sync warning: {syncError}
            </div>
          )}

          {activeTab === 'dashboard' && (
            <DashboardView
              employees={employees}
              logs={logs}
              kioskLinks={kioskLinks}
              remotePunches={remotePunches}
              meta={meta}
              loading={loading}
              seeding={seeding}
              seedProgress={seedProgress}
              onSeedWorkspace={runSeedWorkspace}
              onNavigateKiosk={() => setActiveTab('kiosk')}
              onNavigateEnroll={() => setActiveTab('employees')}
              onNavigateSharedAttendance={() => setActiveTab('shared-attendance')}
              onNavigateLinks={() => setActiveTab('links')}
              onManualScan={recordAttendanceScan}
            />
          )}

          {activeTab === 'kiosk' && (
            <FaceKioskView
              employees={employees}
              logs={logs}
              meta={meta}
              onRecordScan={recordAttendanceScan}
              onNavigateEmployees={() => setActiveTab('employees')}
            />
          )}

          {activeTab === 'shared-attendance' && (
            <SharedAttendanceView
              kioskLinks={kioskLinks}
              remotePunches={remotePunches}
              onToggleLinkActive={toggleKioskLinkActive}
              onToggleLinkShared={toggleKioskLinkShared}
              onToggleLinkEnroll={toggleKioskLinkEnroll}
              onNavigateDashboard={() => setActiveTab('dashboard')}
              onNavigateLinks={() => setActiveTab('links')}
            />
          )}

          {activeTab === 'links' && (
            <AttendanceLinksView
              kioskLinks={kioskLinks}
              activeEmployeeCount={
                employees.filter((e) => e.status === 'active' && e.faceDescriptor.length === 128)
                  .length
              }
              onCreateLink={createKioskLink}
              onToggleLinkActive={toggleKioskLinkActive}
              onToggleLinkShared={toggleKioskLinkShared}
              onToggleLinkEnroll={toggleKioskLinkEnroll}
              onSyncProfiles={syncKioskLinkProfiles}
              onDeleteLink={deleteKioskLink}
              onOpenSharedAttendancePage={() => setActiveTab('shared-attendance')}
            />
          )}

          {activeTab === 'employees' && (
            <EmployeesView
              employees={employees}
              meta={meta}
              onEnroll={enrollEmployee}
              onUpdate={updateEmployee}
              onDelete={removeEmployee}
            />
          )}

          {activeTab === 'reports' && (
            <MonthlyReportsView employees={employees} logs={logs} meta={meta} />
          )}

          {activeTab === 'policy' && (
            <PolicySettingsView
              meta={meta}
              seeding={seeding}
              seedProgress={seedProgress}
              onSaveMeta={saveWorkspaceMeta}
              onSeedWorkspace={runSeedWorkspace}
            />
          )}
        </main>
      </div>
    </div>
  );
}

export default function App() {
  const sharedToken = getSharedTokenFromLocation();
  if (sharedToken) {
    return (
      <ErrorBoundary>
        <RemoteKioskPage linkToken={sharedToken} />
      </ErrorBoundary>
    );
  }

  return (
    <ErrorBoundary>
      <AuthProvider>
        <WorkspaceShell />
      </AuthProvider>
    </ErrorBoundary>
  );
}
