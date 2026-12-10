import { Toaster } from "@/components/ui/sonner";
import { TooltipProvider } from "@/components/ui/tooltip";
import NotFound from "@/pages/NotFound";
import { Route, Switch } from "wouter";
import ErrorBoundary from "./components/ErrorBoundary";
import { ThemeProvider } from "./contexts/ThemeContext";
import Home from "./pages/Home";
import Sponsors from "./pages/Sponsors";
import Universities from "./pages/Universities";
import Members from "./pages/Members";
import MotorQuote from "./pages/MotorQuote";
import Join from "./pages/Join";
import Blog from "./pages/Blog";
import BlogPost from "./pages/BlogPost";
import RareEarthChecklist from "./pages/RareEarthChecklist";
import RareEarthChecklistPrint from "./pages/RareEarthChecklistPrint";
import MagnetFreeTradeoffSheet from "./pages/MagnetFreeTradeoffSheet";
import MagnetFreeTradeoffSheetDownload from "./pages/MagnetFreeTradeoffSheetDownload";
import Subscribe from "./pages/Subscribe";

// Initialize i18n
import "./i18n";

function Router() {
  return (
    <Switch>
      <Route path="/" component={Home} />
      <Route path="/sponsors" component={Sponsors} />
      <Route path="/universities" component={Universities} />
      <Route path="/members" component={Members} />
      <Route path="/motor-quote" component={MotorQuote} />
      <Route path="/join" component={Join} />
      <Route path="/blog" component={Blog} />
      <Route path="/blog/:slug" component={BlogPost} />
      <Route path="/subscribe" component={Subscribe} />
      <Route path="/rare-earth-checklist/print" component={RareEarthChecklistPrint} />
      <Route path="/rare-earth-checklist" component={RareEarthChecklist} />
      <Route path="/magnet-free-tradeoff-sheet/download" component={MagnetFreeTradeoffSheetDownload} />
      <Route path="/magnet-free-tradeoff-sheet" component={MagnetFreeTradeoffSheet} />
      <Route path="/404" component={NotFound} />
      {/* Final fallback route */}
      <Route component={NotFound} />
    </Switch>
  );
}

// NOTE: About Theme
// - First choose a default theme according to your design style (dark or light bg), than change color palette in index.css
//   to keep consistent foreground/background color across components
// - If you want to make theme switchable, pass `switchable` ThemeProvider and use `useTheme` hook

function App() {
  return (
    <ErrorBoundary>
      <ThemeProvider
        defaultTheme="light"
        // switchable
      >
        <TooltipProvider>
          <Toaster />
          <Router />
        </TooltipProvider>
      </ThemeProvider>
    </ErrorBoundary>
  );
}

export default App;
