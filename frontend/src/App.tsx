import { useEffect, useState } from 'react'
import { Archive, History, Moon, RotateCcw, Sun, UserRound, Zap } from 'lucide-react'
import { Link, NavLink, Route, Routes, useLocation } from 'react-router-dom'
import { useAccount } from './context/account'
import { HistoryPage, LoginPage, ProfilePage, SettingsPage } from './pages/Account'
import { Home } from './pages/Home'
import { HelpPage, NotFound, PrivacyPage } from './pages/Info'
import { PairPage } from './pages/Pair'
import { RecoveryPage } from './pages/Recovery'
import { RoomPage } from './pages/Room'
import { SmartExtractPage } from './pages/SmartExtract'

export function App() {
  const { pathname, hash } = useLocation()
  const { user } = useAccount()
  const [theme, setTheme] = useState<'dark' | 'light'>(() => localStorage.getItem('flowdrop-theme') === 'light' ? 'light' : 'dark')
  const toggle = () => setTheme(value => value === 'dark' ? 'light' : 'dark')
  useEffect(() => {
    document.documentElement.dataset.theme = theme
    localStorage.setItem('flowdrop-theme', theme)
  }, [theme])
  useEffect(() => { if (!hash) window.scrollTo(0, 0) }, [pathname, hash])

  return <div className="app">
    <a className="skip-link" href="#content">Skip to content</a>
    <header className="site-header"><div className="shell navbar">
      <Link to="/" className="brand"><span className="brand-mark"><Zap size={19}/></span>Flow<span>Drop</span></Link>
      <nav className="nav-links" aria-label="Main navigation">
        <NavLink to="/send">Send</NavLink><NavLink to="/receive">Receive</NavLink>
        <NavLink to="/recovery"><RotateCcw size={14}/> Recovery</NavLink>
        <NavLink to="/history"><History size={15}/> History</NavLink>
        <NavLink to="/smartextract"><Archive size={15}/> SmartExtract</NavLink>
      </nav>
      <div className="header-actions">
        <button className="icon-button theme-toggle" aria-label={theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'} onClick={toggle}>
          {theme === 'dark' ? <Sun size={17}/> : <Moon size={17}/>}
        </button>
        <Link className="button secondary account-button" to={user ? '/profile' : '/login'}><UserRound size={15}/>{user ? 'Profile' : 'Sign in'}</Link>
      </div>
    </div></header>
    <div id="content" className="page-content"><Routes>
      <Route path="/" element={<Home />} />
      <Route path="/send" element={<PairPage mode="send" />} />
      <Route path="/receive" element={<PairPage mode="receive" />} />
      <Route path="/room/:id" element={<RoomPage />} />
      <Route path="/recovery" element={<RecoveryPage />} />
      <Route path="/history" element={<HistoryPage />} />
      <Route path="/profile" element={<ProfilePage />} />
      <Route path="/login" element={<LoginPage />} />
      <Route path="/register" element={<LoginPage register />} />
      <Route path="/settings" element={<SettingsPage theme={theme} toggle={toggle} />} />
      <Route path="/help" element={<HelpPage />} />
      <Route path="/privacy" element={<PrivacyPage />} />
      <Route path="/smartextract" element={<SmartExtractPage />} />
      <Route path="*" element={<NotFound />} />
    </Routes></div>
    <footer className="site-footer"><div className="shell footer-inner">
      <Link to="/" className="brand"><span className="brand-mark"><Zap size={16}/></span>Flow<span>Drop</span></Link>
      <nav aria-label="Footer"><Link to="/smartextract">SmartExtract</Link><Link to="/help">Help & FAQ</Link><Link to="/privacy">Privacy & security</Link><Link to="/settings">Settings</Link></nav>
    </div></footer>
  </div>
}
