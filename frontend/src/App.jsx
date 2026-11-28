import { BrowserRouter, Link, Navigate, Route, Routes } from 'react-router-dom'
import Dashboard from './Pages/Dashboard.jsx'
import './App.css'
import RiskMap from './Pages/RiskMap.jsx'

function Home() {
  return (
    <main className="welcome-page">
      <div className="welcome-card">
        <span className="brand-mark" aria-hidden="true">E</span>
        <p className="eyebrow">EROALERT · KAKUMA</p>
        <h1>Building resilience together.</h1>
        <p className="welcome-copy">
          Follow community insights and practical guidance for understanding
          and responding to erosion in Kakuma.
        </p>
        <Link className="primary-link" to="/dashboard">
          Open the dashboard <span aria-hidden="true">→</span>
        </Link>
      </div>
    </main>
  )
}

function App() {
  return (
    <BrowserRouter>
      <Routes>
        <Route path="/" element={<Home />} />
        <Route path="/dashboard" element={<Dashboard />} />
        <Route path="/risk-map" element={<RiskMap />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </BrowserRouter>
  )
}

export default App
