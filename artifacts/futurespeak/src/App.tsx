import { type ReactNode } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ErrorBoundary } from '@/components/error-boundary';
import { Toaster } from '@/components/ui/toaster';
import { TooltipProvider } from '@/components/ui/tooltip';
import NotFound from '@/pages/not-found';
import { Route, Switch, useLocation, Router as WouterRouter } from 'wouter';
import { Layout } from '@/components/shell';
import { Home, NewsList, Article, CommunityList, Topic, Initiatives, Initiative, Events, EventPage, SearchPage, Support, Guidelines, Privacy, Unsubscribe, NewsletterConfirm, Person } from '@/pages/public';
import { Login, Register, Recover, Reset, TwoFactor, Dashboard, Profile, Security, Setup } from '@/pages/account';
import { Admin } from '@/pages/admin';
import { IssuesList, IssuePage } from '@/components/issues';

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      retry: (n, e) => n < 2 && ![401, 403, 404].includes((e as { status?: number })?.status ?? 0),
      refetchOnWindowFocus: true,
    },
  },
});

function Router() {
  return (
    <Layout>
      <RoutedErrorBoundary>
        <Switch>
          <Route path="/" component={Home} />
          <Route path="/news" component={NewsList} />
          <Route path="/news/:id" component={Article} />
          <Route path="/issues" component={IssuesList} />
          <Route path="/issues/:id" component={IssuePage} />
          <Route path="/community" component={CommunityList} />
          <Route path="/community/:id" component={Topic} />
          <Route path="/initiatives" component={Initiatives} />
          <Route path="/initiatives/:id" component={Initiative} />
          <Route path="/events" component={Events} />
          <Route path="/events/:id" component={EventPage} />
          <Route path="/search" component={SearchPage} />
          <Route path="/support" component={Support} />
          <Route path="/account/login" component={Login} />
          <Route path="/account/register" component={Register} />
          <Route path="/account/recover" component={Recover} />
          <Route path="/account/reset" component={Reset} />
          <Route path="/account/two-factor" component={TwoFactor} />
          <Route path="/account/profile" component={Profile} />
          <Route path="/account/security" component={Security} />
          <Route path="/account" component={Dashboard} />
          <Route path="/people/:id" component={Person} />
          <Route path="/setup" component={Setup} />
          <Route path="/guidelines" component={Guidelines} />
          <Route path="/privacy" component={Privacy} />
          <Route path="/unsubscribe" component={Unsubscribe} />
          <Route path="/newsletter/confirm" component={NewsletterConfirm} />
          <Route path="/admin" component={Admin} />
          <Route path="/admin/:area" component={Admin} />
          <Route component={NotFound} />
        </Switch>
      </RoutedErrorBoundary>
    </Layout>
  );
}

function RoutedErrorBoundary({ children }: { children: ReactNode }) {
  const [location] = useLocation();
  return <ErrorBoundary resetKey={location}>{children}</ErrorBoundary>;
}

function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <TooltipProvider>
        <WouterRouter base={import.meta.env.BASE_URL.replace(/\/$/, '')}>
          <Router />
        </WouterRouter>
        <Toaster />
      </TooltipProvider>
    </QueryClientProvider>
  );
}

export default App;
