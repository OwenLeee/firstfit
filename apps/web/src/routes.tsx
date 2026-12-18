import { createBrowserRouter, Navigate } from 'react-router'
import { LabLayout } from './LabLayout'
import { CaseListPage } from './pages/CaseListPage'
import { PortalPage } from './pages/PortalPage'

export const router = createBrowserRouter([
  { path: '/', element: <Navigate to="/lab/cases" replace /> },
  {
    // Outside LabLayout: the dentist's page must not open the live stream.
    path: '/d/:token',
    lazy: async () => ({
      Component: (await import('./pages/DentistPage')).DentistPage,
    }),
    hydrateFallbackElement: <p className="page muted">Loading…</p>,
  },
  {
    // Only these routes open the live event stream; /d/:token must not.
    element: <LabLayout />,
    children: [
      { path: '/portal', element: <PortalPage /> },
      { path: '/lab/cases', element: <CaseListPage /> },
      {
        path: '/lab/cases/:id',
        // three.js is only needed here, so the case list loads without it.
        lazy: async () => ({
          Component: (await import('./pages/CaseDetailPage')).CaseDetailPage,
        }),
        // Shown while that chunk loads on a direct visit.
        hydrateFallbackElement: <p className="page muted">Loading…</p>,
      },
    ],
  },
])
