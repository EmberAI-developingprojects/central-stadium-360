import { lazy, Suspense, useEffect, type ReactNode } from "react";
import { Routes, Route, Navigate, useLocation } from "react-router-dom";
import { useAuth, RequireAdmin, RequireStaff, homePathFor } from "./auth";
import Home from "./pages/Home";

const Events = lazy(() => import("./pages/Events"));
const EventDetail = lazy(() => import("./pages/EventDetail"));
const PetitionsOverview = lazy(() => import("./pages/PetitionsOverview"));
const TransparencyDocument = lazy(() => import("./pages/TransparencyDocument"));
const Legal = lazy(() => import("./pages/Legal"));
const Contact = lazy(() => import("./pages/Contact"));
const AboutIntro = lazy(() => import("./pages/About/AboutIntro"));
const AboutDirector = lazy(() => import("./pages/About/AboutDirector"));
const AboutStructure = lazy(() => import("./pages/About/AboutStructure"));
const WatchVOD = lazy(() => import("./pages/WatchVOD"));
const WatchEventDetail = lazy(() => import("./pages/WatchEventDetail"));
const NewsDetail = lazy(() => import("./pages/NewsDetail"));
const News = lazy(() => import("./pages/News"));
const Login = lazy(() => import("./pages/Login"));
const Register = lazy(() => import("./pages/Register"));
const RegisterPhone = lazy(() => import("./pages/RegisterPhone"));
const RegisterEmail = lazy(() => import("./pages/RegisterEmail"));
const ForgotPassword = lazy(() => import("./pages/ForgotPassword"));
const Watch = lazy(() => import("./pages/watch"));
const WatchLive = lazy(() => import("./pages/watch-live/WatchLive"));
const Settings = lazy(() => import("./pages/Settings"));
const Profile = lazy(() => import("./pages/Profile"));
const OrderDetail = lazy(() => import("./pages/OrderDetail"));
const HistoryDetail = lazy(() => import("./pages/HistoryDetail"));
const AdminLayout = lazy(() => import("./admin/AdminLayout"));
const Dashboard = lazy(() => import("./admin/pages/Dashboard"));
const EventsList = lazy(() => import("./admin/pages/EventsList"));
const EventEdit = lazy(() => import("./admin/pages/EventEdit"));
const EventCreate = lazy(() => import("./admin/pages/EventCreate"));
const EventCreateChoose = lazy(
  () => import("./admin/pages/EventCreateChoose"),
);
const AdminEventDetail = lazy(() => import("./admin/pages/EventDetail"));
const OrdersList = lazy(() => import("./admin/pages/OrdersList"));
const OrderView = lazy(() => import("./admin/pages/OrderView"));
const UsersList = lazy(() => import("./admin/pages/UsersList"));
const UserView = lazy(() => import("./admin/pages/UserView"));
const Content = lazy(() => import("./admin/pages/Content"));
const HistoryAdmin = lazy(() => import("./admin/pages/History"));
const Kiosk = lazy(() => import("./admin/pages/Kiosk"));
const AdminScan = lazy(() => import("./admin/pages/Scan"));
const AdminScannedTickets = lazy(
  () => import("./admin/pages/ScannedTickets"),
);
const Gate = lazy(() => import("./pages/Gate/Gate"));
const AdminRink = lazy(() => import("./admin/pages/Rink"));
const ScannerHome = lazy(() => import("./pages/Rink/ScannerHome"));
const RinkCashier = lazy(() => import("./pages/Rink/RinkCashier"));
const RinkSled = lazy(() => import("./pages/Rink/RinkSled"));
const RinkScan = lazy(() => import("./pages/Rink/RinkScan"));
const RinkBoard = lazy(() => import("./pages/Rink/RinkBoard"));

function RouteFallback() {
  return (
    <div className="min-h-screen grid place-items-center bg-white">
      <div className="w-10 h-10 rounded-full border-[3px] border-solid border-black/10 border-t-black/50 [animation:routeSpin_0.9s_linear_infinite]" />
      <style>{`@keyframes routeSpin { to { transform: rotate(360deg); } }`}</style>
    </div>
  );
}

function ScrollToTop() {
  const { pathname, hash } = useLocation();
  useEffect(() => {
    if (hash) {
      const id = hash.slice(1);
      const tryScroll = () => {
        const el = document.getElementById(id);
        if (el) {
          el.scrollIntoView({ behavior: "smooth", block: "start" });
          return true;
        }
        return false;
      };
      if (tryScroll()) return;
      let attempts = 0;
      const timer = window.setInterval(() => {
        attempts += 1;
        if (tryScroll() || attempts > 20) window.clearInterval(timer);
      }, 50);
      return () => window.clearInterval(timer);
    }
    window.scrollTo(0, 0);
  }, [pathname, hash]);
  return null;
}

function GuestOnly({ children }: { children: ReactNode }) {
  const { session } = useAuth();
  if (session && session.identifier) {
    return <Navigate to={homePathFor(session.role)} replace />;
  }
  return <>{children}</>;
}

export default function App() {
  return (
    <>
      <ScrollToTop />
      <Suspense fallback={<RouteFallback />}>
        <Routes>
          <Route
            path="/"
            element={
              <GuestOnly>
                <Home />
              </GuestOnly>
            }
          />
          <Route path="/events" element={<Events />} />
          <Route path="/events/:id" element={<EventDetail />} />
          <Route
            path="/transparency/petitions"
            element={<PetitionsOverview />}
          />
          <Route
            path="/transparency/:slug"
            element={<TransparencyDocument />}
          />
          <Route path="/legal" element={<Legal />} />
          <Route path="/contact" element={<Contact />} />
          <Route path="/about/intro" element={<AboutIntro />} />
          <Route path="/about/director" element={<AboutDirector />} />
          <Route path="/about/structure" element={<AboutStructure />} />
          <Route path="/news" element={<News />} />
          <Route path="/news/:id" element={<NewsDetail />} />
          <Route
            path="/history"
            element={<Navigate to="/about/intro#history" replace />}
          />
          <Route path="/history/:id" element={<HistoryDetail />} />
          <Route
            path="/login"
            element={
              <GuestOnly>
                <Login />
              </GuestOnly>
            }
          />
          <Route
            path="/register"
            element={
              <GuestOnly>
                <Register />
              </GuestOnly>
            }
          />
          <Route
            path="/register/phone"
            element={
              <GuestOnly>
                <RegisterPhone />
              </GuestOnly>
            }
          />
          <Route
            path="/register/email"
            element={
              <GuestOnly>
                <RegisterEmail />
              </GuestOnly>
            }
          />
          <Route
            path="/forgot-password"
            element={
              <GuestOnly>
                <ForgotPassword />
              </GuestOnly>
            }
          />
          <Route path="/watch" element={<Watch />} />
          <Route path="/watch/live/:eventId" element={<WatchLive />} />
          <Route path="/watch/events/:id" element={<WatchEventDetail />} />
          <Route path="/watch/:eventId/vod" element={<WatchVOD />} />
          <Route path="/profile" element={<Profile />} />
          <Route path="/settings" element={<Settings />} />
          <Route path="/orders/:code" element={<OrderDetail />} />
          <Route path="/gate" element={<Gate />} />
          <Route path="/scanner" element={<RequireStaff><ScannerHome /></RequireStaff>} />
          <Route path="/scanner/kass" element={<RequireStaff><RinkCashier /></RequireStaff>} />
          <Route path="/scanner/scan" element={<RequireStaff><RinkScan /></RequireStaff>} />
          <Route path="/scanner/sled" element={<RequireStaff sled><RinkSled /></RequireStaff>} />
          <Route path="/scanner/board" element={<RequireStaff><RinkBoard /></RequireStaff>} />
          <Route
            path="/admin"
            element={
              <RequireAdmin>
                <AdminLayout />
              </RequireAdmin>
            }
          >
            <Route index element={<Dashboard />} />
            <Route path="events" element={<EventsList />} />
            <Route path="events/new" element={<EventCreateChoose />} />
            <Route path="events/new/:channel" element={<EventCreate />} />
            <Route path="events/:id" element={<AdminEventDetail />} />
            <Route path="events/:id/edit" element={<EventEdit />} />
            <Route path="orders" element={<OrdersList />} />
            <Route path="orders/:code" element={<OrderView />} />
            <Route path="kiosk" element={<Kiosk />} />
            <Route path="rink" element={<AdminRink />} />
            <Route path="scan" element={<AdminScan />} />
            <Route path="scanned" element={<AdminScannedTickets />} />
            <Route path="users" element={<UsersList />} />
            <Route path="users/:id" element={<UserView />} />
            <Route path="content" element={<Content />} />
            <Route path="history" element={<HistoryAdmin />} />
          </Route>
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </Suspense>
    </>
  );
}
