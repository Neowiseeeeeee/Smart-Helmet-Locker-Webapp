import { useEffect } from "react";
import { Switch, Route } from "wouter";
import { queryClient } from "./lib/queryClient";
import { QueryClientProvider } from "@tanstack/react-query";
import { Toaster } from "@/components/ui/toaster";
import { TooltipProvider } from "@/components/ui/tooltip";
import { Button } from "@/components/ui/button";
import { closeVirtualKeyboard, VirtualKeyboard } from "@/components/ui/virtual-keyboard";
import { useIdleTimeout } from "@/hooks/use-idle-timeout";
import { AdminSessionProvider } from "@/lib/auth";
import { KioskAccessProvider, useKioskAccess } from "@/lib/kioskAccess";
import { usePublicRealtime } from "@/lib/realtime";
import { useIdleTimeoutMinutes, useVirtualKeyboardEnabled } from "@/lib/uiSettings";
import NotFound from "@/pages/not-found";
import Tutorial from "@/pages/Tutorial";
import Home from "@/pages/Home";
import LockerDetail from "@/pages/LockerDetail";
import AdminLoginPage from "@/pages/AdminLoginPage";
import AdminDashboard from "@/pages/AdminDashboard";
import AdminAnalytics from "@/pages/AdminAnalytics";
import AdminOperations from "@/pages/AdminOperations";
import AdminMaintenance from "@/pages/AdminMaintenance";
import AdminUsers from "@/pages/AdminUsers";
import AdminAccount from "@/pages/AdminAccount";
import AdminLogs from "@/pages/AdminLogs";
import AdminReports from "@/pages/AdminReports";
import DevTools from "@/pages/DevTools";
import KioskUnlockPrompt from "@/components/kiosk/KioskUnlockPrompt";
import { unlockKioskDevice } from "@/lib/kioskAccess";
import { useApplyKeypadInputToFocusedElement } from "@/lib/keypad";

function KioskGate({ children }: { children: React.ReactNode }) {
  const kioskAccess = useKioskAccess();

  if (!kioskAccess.authorized) {
    return (
      <KioskUnlockPrompt
        onUnlock={async (password) => {
          await unlockKioskDevice('superadmin', password);
        }}
      />
    );
  }

  return <>{children}</>;
}

function AdminLoginEntry() {
  return <AdminLoginPage mode="admin" />;
}

function GatedHome() {
  return (
    <KioskGate>
      <Home />
    </KioskGate>
  );
}

function GatedLockerDetail() {
  return (
    <KioskGate>
      <LockerDetail />
    </KioskGate>
  );
}

function GatedTutorial() {
  return (
    <KioskGate>
      <Tutorial />
    </KioskGate>
  );
}

function GatedDevTools() {
  return (
    <KioskGate>
      <DevTools />
    </KioskGate>
  );
}

function Router() {
  const { minutes: idleMinutes } = useIdleTimeoutMinutes();
  const { resetTimer, warningActive, secondsLeft } = useIdleTimeout(idleMinutes * 60 * 1000);
  usePublicRealtime(true);
  useApplyKeypadInputToFocusedElement();

  return (
    <>
      <Switch>
        <Route path="/" component={GatedHome} />
        <Route path="/login" component={AdminLoginEntry} />
        <Route path="/admin/login" component={AdminLoginEntry} />
        <Route path="/home" component={GatedHome} />
        <Route path="/locker/:id" component={GatedLockerDetail} />
        <Route path="/tutorial" component={GatedTutorial} />
        <Route path="/dev" component={GatedDevTools} />
        <Route path="/admin" component={AdminDashboard} />
        <Route path="/admin/analytics" component={AdminAnalytics} />
        <Route path="/admin/operations" component={AdminOperations} />
        <Route path="/admin/maintenance" component={AdminMaintenance} />
        <Route path="/admin/reports" component={AdminReports} />
        <Route path="/admin/contacts" component={AdminUsers} />
        <Route path="/admin/users" component={AdminUsers} />
        <Route path="/admin/logs" component={AdminLogs} />
        <Route path="/admin/account" component={AdminAccount} />
        <Route component={NotFound} />
      </Switch>

      {warningActive && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-sm">
          <div className="mx-4 w-full max-w-sm rounded-2xl bg-background p-8 text-center shadow-2xl">
            <div className="text-6xl font-black tabular-nums text-destructive">{secondsLeft}</div>
            <h2 className="mt-4 text-2xl font-bold tracking-tight">Session Ending Soon</h2>
            <p className="mt-3 text-sm text-muted-foreground">
              No activity has been detected. This session will{' '}
              <strong className="text-foreground">automatically return to the home screen</strong> in{' '}
              <strong className="text-destructive">{secondsLeft} second{secondsLeft !== 1 ? 's' : ''}</strong>.
            </p>
            <Button className="mt-6 w-full" size="lg" onClick={resetTimer}>
              I'm still here
            </Button>
          </div>
        </div>
      )}
    </>
  );
}

function App() {
  const { enabled: virtualKeyboardEnabled } = useVirtualKeyboardEnabled();

  useEffect(() => {
    if (!virtualKeyboardEnabled) {
      closeVirtualKeyboard();
    }
  }, [virtualKeyboardEnabled]);

  return (
    <QueryClientProvider client={queryClient}>
      <AdminSessionProvider>
        <KioskAccessProvider>
          <TooltipProvider>
            <Toaster />
            <Router />
            {virtualKeyboardEnabled ? <VirtualKeyboard /> : null}
          </TooltipProvider>
        </KioskAccessProvider>
      </AdminSessionProvider>
    </QueryClientProvider>
  );
}

export default App;
