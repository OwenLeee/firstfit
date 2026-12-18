import { Outlet } from 'react-router'
import { useLiveUpdates } from './live'

/** Parent of every lab page. The public dentist page must stay outside it. */
export function LabLayout() {
  useLiveUpdates()
  return <Outlet />
}
