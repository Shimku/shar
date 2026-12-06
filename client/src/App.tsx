import React, { Suspense, lazy } from "react";
import { Toaster } from "@/components/ui/sonner";
import { TooltipProvider } from "@/components/ui/tooltip";
import NotFound from "@/pages/NotFound";
import { Route, Switch } from "wouter";
import ErrorBoundary from "./components/ErrorBoundary";
import { ThemeProvider } from "./contexts/ThemeContext";
import Home from "./pages/Home";

const Screen = lazy(() => import("./pages/Screen"));
const Host = lazy(() => import("./pages/Host"));
const HostSounds = lazy(() => import("./pages/HostSounds"));
const KindLink = lazy(() => import("./pages/KindLink"));
const Clips = lazy(() => import("./pages/Clips"));
const About = lazy(() => import("./pages/About"));

function PageFallback() {
  return (
    <div className="min-h-screen bg-[#06070b] flex items-center justify-center text-xs text-slate-400">
      Loading Strata...
    </div>
  );
}

function Router() {
  return (
    <Suspense fallback={<PageFallback />}>
      <Switch>
        <Route path="/" component={Home} />
        <Route path="/screen" component={Screen} />
        <Route path="/host" component={Host} />
        <Route path="/host/sounds" component={HostSounds} />
        <Route path="/k/:token" component={KindLink} />
        <Route path="/clips" component={Clips} />
        <Route path="/about" component={About} />
        <Route path="/404" component={NotFound} />
        <Route component={NotFound} />
      </Switch>
    </Suspense>
  );
}

function App() {
  return (
    <ErrorBoundary>
      <ThemeProvider defaultTheme="dark">
        <TooltipProvider>
          <Toaster />
          <Router />
        </TooltipProvider>
      </ThemeProvider>
    </ErrorBoundary>
  );
}

export default App;
