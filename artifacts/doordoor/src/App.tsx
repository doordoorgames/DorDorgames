import { SiteLanguageProvider } from "@/components/site-language";
import { Switch, Route, Router as WouterRouter, useLocation } from "wouter";
import { useEffect } from "react";
import { applyStoredScene } from "@/time-of-day";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Toaster } from "@/components/ui/toaster";
import { TooltipProvider } from "@/components/ui/tooltip";
import { AnimatePresence } from "framer-motion";
import { setBaseUrl } from "@workspace/api-client-react";
import NotFound from "@/pages/not-found";
import {
  PaymentResult,
  Pricing,
  Purchase,
} from "@/pages/public-site";
import RooftopHome from "@/pages/rooftop-home";
import Join from "@/pages/join";
import Play from "@/pages/play";
import { useRememberPage } from "@/previous-page";
import Host from "@/pages/host";
import Account from "@/pages/account";
import HostDashboard from "@/pages/host-dashboard";
import RoomView from "@/pages/room";
import AdminLogin from "@/pages/admin";
import AdminDashboard from "@/pages/admin-dashboard";
import GameLauncher from "@/pages/game-launcher";
import ShelvedGames from "@/pages/shelved-games";

setBaseUrl(
  import.meta.env.VITE_API_BASE_URL ??
    "https://dordorgames-production.up.railway.app",
);

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      retry: false,
      staleTime: 30_000,
      refetchOnWindowFocus: false,
    },
  },
});

function Router() {
  const [location] = useLocation();
  useRememberPage();
  useEffect(() => {
    applyStoredScene();
  }, [location]);
  return (
    <AnimatePresence mode="wait">
      <Switch>
        {/* Platform routes */}
        <Route path="/" component={RooftopHome} />
        <Route path="/pricing" component={Pricing} />
        <Route path="/checkout" component={Purchase} />
        <Route path="/purchase" component={Purchase} />
        <Route path="/payment-result" component={PaymentResult} />
        <Route path="/play" component={Play} />
        <Route path="/join" component={Join} />
        <Route path="/join/:code" component={Join} />
        <Route path="/account" component={Account} />
        <Route path="/login" component={Account} />
        <Route path="/host" component={Host} />
        <Route path="/host/dashboard" component={HostDashboard} />
        <Route path="/room/:code" component={RoomView} />
        <Route path="/admin" component={AdminLogin} />
        <Route path="/admin/dashboard" component={AdminDashboard} />
        <Route path="/shelved" component={ShelvedGames} />

        {/* Game launcher routes */}
        <Route path="/tfadhloon" component={GameLauncher} />
        <Route path="/aljasoos" component={GameLauncher} />
        <Route path="/flash" component={GameLauncher} />
        <Route path="/yesno" component={GameLauncher} />
        <Route path="/bomb" component={GameLauncher} />
        <Route path="/reactor" component={GameLauncher} />
        <Route path="/forehead" component={GameLauncher} />
        <Route path="/guessthecharacter" component={GameLauncher} />
        <Route path="/charades" component={GameLauncher} />
        <Route path="/dots" component={GameLauncher} />
        <Route path="/spy" component={GameLauncher} />
        <Route path="/doyouknowme" component={GameLauncher} />

        <Route component={NotFound} />
      </Switch>
    </AnimatePresence>
  );
}

function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <TooltipProvider>
        <WouterRouter base={import.meta.env.BASE_URL.replace(/\/$/, "")}>
          <SiteLanguageProvider>
            <Router />
          </SiteLanguageProvider>
        </WouterRouter>
        <Toaster />
      </TooltipProvider>
    </QueryClientProvider>
  );
}

export default App;

