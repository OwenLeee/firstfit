import { createBrowserRouter, Navigate, type RouteObject } from 'react-router'
import { LabLayout } from './LabLayout'
import { DoctorListPage } from './doctors/DoctorListPage'
import { DoctorPage } from './doctors/DoctorPage'
import { CaseListPage } from './pages/CaseListPage'
import { PortalPage } from './pages/PortalPage'
import { DentistRouteError, LabRouteError } from './RouteError'

export const routes: RouteObject[] = [
  { path: '/', element: <Navigate to="/lab/cases" replace /> },
  {
    // Outside LabLayout: the dentist's page must not open the live stream.
    path: '/d/:token',
    lazy: async () => ({
      Component: (await import('./pages/DentistPage')).DentistPage,
    }),
    hydrateFallbackElement: <p className="page muted">Loading…</p>,
    errorElement: <DentistRouteError />,
  },
  {
    // Only these routes open the live event stream; /d/:token must not.
    element: <LabLayout />,
    errorElement: <LabRouteError />,
    children: [
      { path: '/portal', element: <PortalPage /> },
      { path: '/lab/cases', element: <CaseListPage /> },
      { path: '/lab/doctors', element: <DoctorListPage /> },
      { path: '/lab/doctors/:id', element: <DoctorPage /> },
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
]

export const router = createBrowserRouter(routes)
