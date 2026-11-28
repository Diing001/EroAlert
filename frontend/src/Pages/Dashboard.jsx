import { Link } from 'react-router-dom'
import './Dashboard.css'

const focusAreas = [
  {
    number: '01',
    title: 'Follow runoff',
    description:
      'Notice where rainwater flows and where it begins to collect or cut into the soil.',
    tag: 'Water pathways',
  },
  {
    number: '02',
    title: 'Spot early signs',
    description:
      'Look for new channels, exposed roots, unstable edges, or soil washed onto paths.',
    tag: 'Erosion indicators',
  },
  {
    number: '03',
    title: 'Share safely',
    description:
      'Record the location and date of an observation. Keep a safe distance from unstable ground.',
    tag: 'Community reporting',
  },
]

function Dashboard() {
  return (
    <main className="dashboard-page">
      <aside className="dashboard-sidebar">
        <Link className="dashboard-brand" to="/" aria-label="EroAlert home">
          <span className="dashboard-brand-mark" aria-hidden="true">E</span>
          <span>
            <strong>EroAlert</strong>
            <small>Kakuma community</small>
          </span>
        </Link>

        <p className="sidebar-label">WORKSPACE</p>
        <nav className="sidebar-nav" aria-label="Dashboard navigation">
          <a className="sidebar-link active" href="#overview" aria-current="page">
            <span aria-hidden="true">⌂</span> Overview
          </a>
          <a className="sidebar-link" href="#focus-areas">
            <span aria-hidden="true">◉</span> Erosion watch
          </a>
          <a className="sidebar-link" href="#guidance">
            <span aria-hidden="true">↗</span> Community guidance
          </a>
          <Link className="sidebar-link" to="/risk-map">
            <span aria-hidden="true">⌖</span> Risk map
          </Link>
        </nav>

        <div className="sidebar-note">
          <span className="note-icon" aria-hidden="true">✦</span>
          <strong>Local knowledge matters</strong>
          <p>Community observations help build a clearer picture of changing conditions.</p>
        </div>
      </aside>

      <section className="dashboard-main" id="overview">
        <header className="dashboard-topbar">
          <div className="breadcrumb">
            <span>Workspace</span><span aria-hidden="true">/</span><strong>Overview</strong>
          </div>
        </header>

        <div className="dashboard-content">
          <section className="dashboard-heading">
            <div>
              <p className="dashboard-eyebrow">KAKUMA · COMMUNITY RESILIENCE</p>
              <h1>Erosion watch</h1>
              <p className="dashboard-intro">
                Practical information for understanding erosion and supporting
                safer, more resilient communities.
              </p>
            </div>
            <span className="watch-status">
              <span aria-hidden="true"></span> Community monitoring
            </span>
          </section>

          <section className="overview-card" aria-label="Erosion overview">
            <div className="overview-copy">
              <span className="overview-kicker">LOCAL LANDSCAPE · FIELD GUIDE</span>
              <h2>Small changes can tell a bigger story.</h2>
              <p>
                Runoff, drainage, and exposed soil are useful things to observe.
                Use this space to learn what to look for and how to share
                information responsibly.
              </p>
              <a className="overview-link" href="#focus-areas">
                Explore the focus areas <span aria-hidden="true">→</span>
              </a>
            </div>
            <div className="landscape-art" role="img" aria-label="Illustration of dry hills and a winding runoff channel">
              <span className="sun"></span>
              <span className="hill hill-back"></span>
              <span className="hill hill-front"></span>
              <span className="runoff-line"></span>
              <span className="map-label">KAKUMA</span>
            </div>
          </section>

          <section className="focus-section" id="focus-areas">
            <div className="section-heading">
              <div>
                <p className="dashboard-eyebrow">OBSERVE & UNDERSTAND</p>
                <h2>Focus areas</h2>
              </div>
              <span className="section-caption">A practical starting point</span>
            </div>
            <div className="focus-grid">
              {focusAreas.map((area) => (
                <article className="focus-card" key={area.number}>
                  <div className="focus-card-top">
                    <span className="focus-number">{area.number}</span>
                    <span className="focus-arrow" aria-hidden="true">↗</span>
                  </div>
                  <h3>{area.title}</h3>
                  <p>{area.description}</p>
                  <span className="focus-tag">{area.tag}</span>
                </article>
              ))}
            </div>
          </section>

          <section className="guidance-panel" id="guidance">
            <div className="guidance-icon" aria-hidden="true">i</div>
            <div>
              <h2>Keep observations useful and safe</h2>
              <p>
                Note what changed, when you saw it, and the general location.
                Do not enter gullies or approach unstable slopes to collect information.
              </p>
            </div>
            <span className="illustrative-note">Guidance only · Not live field data</span>
          </section>
          <footer className="dashboard-footer">
            EroAlert <span aria-hidden="true">·</span> Community knowledge for a resilient Kakuma
          </footer>
        </div>
      </section>
    </main>
  )
}

export default Dashboard