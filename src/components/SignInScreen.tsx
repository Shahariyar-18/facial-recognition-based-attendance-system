import { Camera, FileSpreadsheet, ShieldCheck } from 'lucide-react';
import { useAuth } from '../context/AuthContext';

export function SignInScreen() {
  const { signInWithGoogle, signingIn, authError } = useAuth();

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col justify-between p-6 lg:p-12">
      <header className="max-w-5xl w-full mx-auto flex items-center justify-between border-b border-slate-200 pb-5">
        <span className="text-lg font-bold tracking-tight text-slate-900 font-display whitespace-nowrap shrink-0">
          Meridian Attend
        </span>
        <span className="text-xs text-slate-500">
          Biometric Workforce Attendance
        </span>
      </header>

      <main className="max-w-5xl w-full mx-auto my-auto py-12 grid grid-cols-1 lg:grid-cols-12 gap-12 items-center">
        <div className="lg:col-span-7 space-y-6">
          <h1
            className="text-4xl lg:text-5xl font-bold tracking-tight text-slate-900 leading-[1.12]"
            style={{ textWrap: 'balance' }}
          >
            Facial recognition attendance with real-time workforce analytics
          </h1>
          <p className="text-base text-slate-600 leading-relaxed max-w-xl">
            Enroll employee facial profiles, capture live check-ins and check-outs
            at the camera terminal, monitor daily punctuality across departments,
            and export automated monthly reports to Excel and CSV.
          </p>

          <div className="pt-2 flex flex-wrap items-center gap-4">
            <button
              type="button"
              onClick={signInWithGoogle}
              disabled={signingIn}
              className="px-6 py-3 bg-blue-700 hover:bg-blue-800 disabled:opacity-60 text-white text-sm font-semibold rounded-lg transition-colors cursor-pointer whitespace-nowrap shrink-0"
            >
              {signingIn ? 'Connecting Account...' : 'Sign in with Google'}
            </button>
          </div>

          {authError && (
            <div className="p-3.5 bg-red-50 border border-red-200 rounded-lg text-sm text-red-700 max-w-lg">
              {authError}
            </div>
          )}
        </div>

        <div className="lg:col-span-5 bg-white border border-slate-200 rounded-xl p-7 space-y-6">
          <h2 className="text-base font-semibold text-slate-900">
            Included in this workspace
          </h2>

          <div className="space-y-5">
            <div className="flex items-start gap-3.5">
              <div className="w-9 h-9 rounded-lg bg-slate-100 border border-slate-200 flex items-center justify-center shrink-0 text-slate-700">
                <Camera className="w-4 h-4" />
              </div>
              <div>
                <h3 className="text-sm font-semibold text-slate-900">
                  Live Camera & Photo Terminal
                </h3>
                <p className="text-xs text-slate-600 mt-1 leading-relaxed">
                  In-browser 128-D facial landmark matching for instant employee
                  check-in and check-out without external hardware.
                </p>
              </div>
            </div>

            <div className="flex items-start gap-3.5">
              <div className="w-9 h-9 rounded-lg bg-slate-100 border border-slate-200 flex items-center justify-center shrink-0 text-slate-700">
                <ShieldCheck className="w-4 h-4" />
              </div>
              <div>
                <h3 className="text-sm font-semibold text-slate-900">
                  Real-Time Attendance Analytics
                </h3>
                <p className="text-xs text-slate-600 mt-1 leading-relaxed">
                  Track present headcount, late arrivals, department breakdown,
                  and worked hours live as employees scan.
                </p>
              </div>
            </div>

            <div className="flex items-start gap-3.5">
              <div className="w-9 h-9 rounded-lg bg-slate-100 border border-slate-200 flex items-center justify-center shrink-0 text-slate-700">
                <FileSpreadsheet className="w-4 h-4" />
              </div>
              <div>
                <h3 className="text-sm font-semibold text-slate-900">
                  Automated Monthly Excel & CSV Reports
                </h3>
                <p className="text-xs text-slate-600 mt-1 leading-relaxed">
                  Multi-sheet Excel workbooks with daily attendance matrices,
                  overtime totals, and full audit logs.
                </p>
              </div>
            </div>
          </div>
        </div>
      </main>

      <footer className="max-w-5xl w-full mx-auto border-t border-slate-200 pt-5 flex items-center justify-between text-xs text-slate-500">
        <span>Meridian Attend</span>
        <span>Secure Cloud Firestore Storage</span>
      </footer>
    </div>
  );
}
