import { Suspense, lazy, useEffect } from 'react'
import { Navigate, Route, Routes, useLocation } from 'react-router-dom'

import Layout from './components/Layout.jsx'
import { Loading } from './components/ui.jsx'
import { useAuth } from './lib/auth.jsx'
import { chooseApp } from './lib/install.js'
import { OrgProvider } from './lib/org.jsx'
import Login from './pages/Login.jsx'

// Each page is its own chunk, fetched the first time it is opened: a borrower
// on the portal or the application form no longer downloads every staff page,
// and staff sign in to a smaller first load.
const Account = lazy(() => import('./pages/Account.jsx'))
const Apply = lazy(() => import('./portal/Apply.jsx'))
const Arrears = lazy(() => import('./pages/Arrears.jsx'))
const Audit = lazy(() => import('./pages/Audit.jsx'))
const BankRec = lazy(() => import('./pages/BankRec.jsx'))
const BorrowerDetail = lazy(() => import('./pages/BorrowerDetail.jsx'))
const BorrowerForm = lazy(() => import('./pages/BorrowerForm.jsx'))
const Borrowers = lazy(() => import('./pages/Borrowers.jsx'))
const BulkImport = lazy(() => import('./pages/BulkImport.jsx'))
const BulkMessages = lazy(() => import('./pages/BulkMessages.jsx'))
const Charges = lazy(() => import('./pages/Charges.jsx'))
const Collections = lazy(() => import('./pages/Collections.jsx'))
const CollectionsWork = lazy(() => import('./pages/CollectionsWork.jsx'))
const Currencies = lazy(() => import('./pages/Currencies.jsx'))
const Dashboard = lazy(() => import('./pages/Dashboard.jsx'))
const Funding = lazy(() => import('./pages/Funding.jsx'))
const GoLive = lazy(() => import('./pages/GoLive.jsx'))
const Groups = lazy(() => import('./pages/Groups.jsx'))
const Jobs = lazy(() => import('./pages/Jobs.jsx'))
const Journals = lazy(() => import('./pages/Journals.jsx'))
const Ledger = lazy(() => import('./pages/Ledger.jsx'))
const LoanBookImport = lazy(() => import('./pages/LoanBookImport.jsx'))
const LoanDetail = lazy(() => import('./pages/LoanDetail.jsx'))
const LoanNew = lazy(() => import('./pages/LoanNew.jsx'))
const Loans = lazy(() => import('./pages/Loans.jsx'))
const Notifications = lazy(() => import('./pages/Notifications.jsx'))
const OnlineApplications = lazy(() => import('./pages/OnlineApplications.jsx'))
const Payments = lazy(() => import('./pages/Payments.jsx'))
const Payouts = lazy(() => import('./pages/Payouts.jsx'))
const Payroll = lazy(() => import('./pages/Payroll.jsx'))
const Performance = lazy(() => import('./pages/Performance.jsx'))
const Periods = lazy(() => import('./pages/Periods.jsx'))
const Portal = lazy(() => import('./portal/Portal.jsx'))
const PortalRequests = lazy(() => import('./pages/PortalRequests.jsx'))
const Products = lazy(() => import('./pages/Products.jsx'))
const Provisioning = lazy(() => import('./pages/Provisioning.jsx'))
const Savings = lazy(() => import('./pages/Savings.jsx'))
const Screening = lazy(() => import('./pages/Screening.jsx'))
const SetPassword = lazy(() => import('./pages/SetPassword.jsx'))
const ChangeTemporaryPassword = lazy(() => import('./pages/ChangeTemporaryPassword.jsx'))
const Settings = lazy(() => import('./pages/Settings.jsx'))
const Spreadsheets = lazy(() => import('./pages/Spreadsheets.jsx'))
const Till = lazy(() => import('./pages/Till.jsx'))
const Transactions = lazy(() => import('./pages/Transactions.jsx'))
const Users = lazy(() => import('./pages/Users.jsx'))
const communications = (name) =>
  lazy(() => import('./pages/Communications.jsx').then((m) => ({ default: m[name] })))
const CommunicationsAutomation = communications('CommunicationsAutomation')
const CommunicationsChannels = communications('CommunicationsChannels')
const CommunicationsOverview = communications('CommunicationsOverview')
const CommunicationsWording = communications('CommunicationsWording')

/** Blocks a route for users without any of the named access rights. */
function RequireRight({ rights, children }) {
  const { can } = useAuth()
  if (!can(...rights)) return <Navigate to="/dashboard" replace />
  return children
}

export default function App() {
  const { status, user } = useAuth()
  const { pathname } = useLocation()

  // Which app this page installs as: the staff system, or a borrower's "My loans".
  useEffect(() => chooseApp(pathname), [pathname])

  // The borrower portal stands apart from the staff application: its own sign-in,
  // its own token, and no staff page reachable from it.
  if (pathname === '/apply') {
    return (
      <Suspense fallback={<Loading what="Opening the application form" />}>
        <Routes>
          <Route path="/apply" element={<Apply />} />
        </Routes>
      </Suspense>
    )
  }
  // Choosing a password from an invitation or reset link: before the session
  // check, so it works whoever is (or is not) signed in on this browser.
  if (pathname === '/set-password') {
    return (
      <Suspense fallback={<Loading what="Opening your link" />}>
        <SetPassword />
      </Suspense>
    )
  }
  if (pathname === '/portal' || pathname.startsWith('/portal/')) {
    return (
      <Suspense fallback={<Loading what="Opening the portal" />}>
        <Routes>
          <Route path="/portal/*" element={<Portal />} />
        </Routes>
      </Suspense>
    )
  }

  if (status === 'loading') return <Loading what="Restoring your session" />
  if (status !== 'signed-in') return <Login />
  // A temporary password an administrator gave: their own first, then the system.
  if (user?.must_change_password) {
    return (
      <Suspense fallback={<Loading what="Opening" />}>
        <ChangeTemporaryPassword />
      </Suspense>
    )
  }

  return (
    <OrgProvider>
      <Routes>
        <Route element={<Layout />}>
          <Route index element={<Navigate to="/dashboard" replace />} />
          <Route path="/dashboard" element={<Dashboard />} />

          <Route path="/borrowers" element={<Borrowers />} />
          <Route path="/borrowers/new" element={<BorrowerForm />} />
          <Route path="/borrowers/:id" element={<BorrowerDetail />} />
          <Route path="/borrowers/:id/edit" element={<BorrowerForm />} />
          <Route path="/groups" element={<Groups />} />
          <Route path="/portal-requests" element={<PortalRequests />} />
          <Route path="/online-applications" element={<OnlineApplications />} />
          <Route path="/screening" element={<Screening />} />
          <Route path="/payouts" element={<Payouts />} />
          <Route path="/savings" element={<Savings />} />

          <Route path="/loans" element={<Loans />} />
          <Route path="/loans/new" element={<LoanNew />} />
          <Route path="/loans/:id" element={<LoanDetail />} />

          <Route path="/collections" element={<Collections />} />
          <Route path="/collections/work" element={<CollectionsWork />} />
          <Route
            path="/till"
            element={
              <RequireRight rights={['cash']}>
                <Till />
              </RequireRight>
            }
          />
          <Route path="/arrears" element={<Arrears />} />
          <Route path="/payroll" element={<Payroll />} />
          <Route
            path="/imports"
            element={
              <RequireRight rights={['cash']}>
                <BulkImport />
              </RequireRight>
            }
          />
          <Route
            path="/imports/loan-book"
            element={
              <RequireRight rights={['admin']}>
                <LoanBookImport />
              </RequireRight>
            }
          />
          <Route path="/notifications" element={<Notifications />} />
          <Route path="/communications" element={<CommunicationsOverview />} />
          <Route path="/communications/bulk" element={<BulkMessages />} />
          <Route path="/communications/automation" element={<CommunicationsAutomation />} />
          <Route path="/communications/wording" element={<CommunicationsWording />} />
          <Route path="/communications/channels" element={<CommunicationsChannels />} />
          <Route path="/payments" element={<Payments />} />

          <Route path="/transactions" element={<Transactions />} />
          <Route path="/ledger" element={<Ledger />} />
          <Route path="/journals" element={<Journals />} />
          <Route path="/bank-reconciliation" element={<BankRec />} />
          <Route path="/funding" element={<Funding />} />
          <Route path="/currencies" element={<Currencies />} />
          <Route path="/performance" element={<Performance />} />
          <Route path="/spreadsheets" element={<Spreadsheets />} />
          <Route path="/provisioning" element={<Provisioning />} />
          <Route path="/periods" element={<Periods />} />


          <Route path="/products" element={<Products />} />
          <Route path="/charges" element={<Charges />} />
          <Route path="/account" element={<Account />} />
          <Route
            path="/users"
            element={
              <RequireRight rights={['admin']}>
                <Users />
              </RequireRight>
            }
          />
          <Route
            path="/settings"
            element={
              <RequireRight rights={['admin']}>
                <Settings />
              </RequireRight>
            }
          />
          <Route
            path="/go-live"
            element={
              <RequireRight rights={['admin']}>
                <GoLive />
              </RequireRight>
            }
          />
          <Route
            path="/jobs"
            element={
              <RequireRight rights={['admin']}>
                <Jobs />
              </RequireRight>
            }
          />
          <Route
            path="/audit"
            element={
              <RequireRight rights={['admin']}>
                <Audit />
              </RequireRight>
            }
          />
          <Route path="*" element={<Navigate to="/dashboard" replace />} />
        </Route>
      </Routes>
    </OrgProvider>
  )
}
