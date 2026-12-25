import { lazy, Suspense } from 'react';
import { BrowserRouter, Route, Routes } from 'react-router';
import { HomePage } from './HomePage';
import { SettingsPage } from './SettingsPage';
import { NightFilter } from '../ui/NightFilter';
import { ErrorBoundary } from '../ui/ErrorBoundary';

// Code splitting (DECISIONS D1) : un joueur ne télécharge pas la console, et inversement.
const PlayerMapPage = lazy(() => import('../player/PlayerMapPage').then((m) => ({ default: m.PlayerMapPage })));
const JoinPage = lazy(() => import('../player/JoinPage').then((m) => ({ default: m.JoinPage })));
const ConsoleHome = lazy(() => import('../console/ConsoleHome').then((m) => ({ default: m.ConsoleHome })));
const GamePage = lazy(() => import('../console/GamePage').then((m) => ({ default: m.GamePage })));
const ReplayPage = lazy(() => import('../replay/ReplayPage').then((m) => ({ default: m.ReplayPage })));
const GamesPage = lazy(() => import('../games/GamesPage').then((m) => ({ default: m.GamesPage })));
const MyReplayPage = lazy(() => import('../games/MyReplayPage').then((m) => ({ default: m.MyReplayPage })));
const ReplayFilePage = lazy(() => import('../replay/ReplayPage').then((m) => ({ default: m.ReplayFilePage })));
const ApiKeysPage = lazy(() => import('../console/ApiKeysPage').then((m) => ({ default: m.ApiKeysPage })));
const SandboxPage = lazy(() => import('../sandbox/SandboxPage').then((m) => ({ default: m.SandboxPage })));
const DronePilotPage = lazy(() => import('../drones/DronePilotPage').then((m) => ({ default: m.DronePilotPage })));
const PrivacyPage = lazy(() => import('./PrivacyPage').then((m) => ({ default: m.PrivacyPage })));
const FlagCodePage = lazy(() => import('../flags/FlagCodePage').then((m) => ({ default: m.FlagCodePage })));
const DemoPage = lazy(() => import('../demo/DemoPage').then((m) => ({ default: m.DemoPage })));
const LoginPage = lazy(() => import('../console/LoginPage').then((m) => ({ default: m.LoginPage })));
const ForgotPasswordPage = lazy(() => import('../console/PasswordPages').then((m) => ({ default: m.ForgotPasswordPage })));
const ResetPasswordPage = lazy(() => import('../console/PasswordPages').then((m) => ({ default: m.ResetPasswordPage })));

export function App() {
  return (
    <BrowserRouter basename={import.meta.env.BASE_URL.replace(/\/$/, '')}>
      <ErrorBoundary>
        <Suspense fallback={null}>
          <Routes>
            <Route path="/" element={<HomePage />} />
            <Route path="/settings" element={<SettingsPage />} />
            <Route path="/demo/:tourId?" element={<DemoPage />} />
            <Route path="/drone" element={<DronePilotPage />} />
            <Route path="/confidentialite" element={<PrivacyPage />} />
            <Route path="/app" element={<PlayerMapPage />} />
            <Route path="/sandbox" element={<SandboxPage />} />
            <Route path="/games" element={<GamesPage />} />
            <Route path="/games/:gameId" element={<MyReplayPage />} />
            <Route path="/join" element={<JoinPage />} />
            <Route path="/join/:token" element={<JoinPage />} />
            <Route path="/f/:code" element={<FlagCodePage />} />
            <Route path="/console" element={<ConsoleHome />} />
            <Route path="/console/games/:gameId" element={<GamePage />} />
            <Route path="/console/api-keys" element={<ApiKeysPage />} />
            <Route path="/console/games/:gameId/replay" element={<ReplayPage />} />
            <Route path="/console/replay" element={<ReplayFilePage />} />
            <Route path="/console/login" element={<LoginPage mode="login" />} />
            <Route path="/console/register" element={<LoginPage mode="register" />} />
            <Route path="/console/forgot" element={<ForgotPasswordPage />} />
            <Route path="/console/reset" element={<ResetPasswordPage />} />
            <Route path="*" element={<HomePage />} />
          </Routes>
        </Suspense>
      </ErrorBoundary>
      <NightFilter />
    </BrowserRouter>
  );
}
