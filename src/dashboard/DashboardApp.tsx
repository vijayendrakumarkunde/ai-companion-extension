import { HashRouter, Navigate, Route, Routes } from 'react-router-dom';
import { DashboardLayout } from './components/DashboardLayout';
import { OverviewPage } from './pages/OverviewPage';
import { CheckpointsPage } from './pages/CheckpointsPage';
import { NotesPage } from './pages/NotesPage';
import { CapsulesPage } from './pages/CapsulesPage';
import { GlobalSearchPage } from './pages/GlobalSearchPage';
import { SettingsPage } from './pages/SettingsPage';
import { AboutPage } from './pages/AboutPage';

export function DashboardApp() {
  return (
    <HashRouter future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
      <Routes>
        <Route path="/" element={<DashboardLayout />}>
          <Route index element={<OverviewPage />} />
          <Route path="checkpoints" element={<CheckpointsPage />} />
          <Route path="notes" element={<NotesPage />} />
          <Route path="capsules" element={<CapsulesPage />} />
          <Route path="search" element={<GlobalSearchPage />} />
          <Route path="settings" element={<SettingsPage />} />
          <Route path="about" element={<AboutPage />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Route>
      </Routes>
    </HashRouter>
  );
}
