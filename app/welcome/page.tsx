export const metadata = { title: "ACC" };

export default function WelcomePage() {
  return (
    <>
      <header className="site-nav">
        <a className="brand" href="/welcome">
          <span className="mark" aria-hidden="true">A</span>
          <strong>ACC</strong>
        </a>
        <a className="btn" href="https://x.com/VaibhavCreates">Follow the build on X</a>
      </header>
      <section className="hero">
        <div>
          <h1>I'm building ACC to help people post the right things and reach the right people on X.</h1>
          <p>It's a private V1 right now, and I'm building it for my own daily use first.</p>
          <a className="btn primary" href="https://x.com/VaibhavCreates">Follow the build on X</a>
        </div>
        <figure>
          <img src="/design/discover-preview.png" alt="Discover screen, shown whole" />
          <figcaption>Design preview · example content</figcaption>
        </figure>
      </section>
      <section className="site-row">
        <h2>Why I'm building it</h2>
        <p>Building things got a lot faster. Getting people to care about what you built is still the slow part, and I've felt that myself while building ACC. So I'm starting with marketing first: the posting, the replies, the people.</p>
      </section>
      <section className="site-row">
        <h2>What's in V1 today</h2>
        <div>
          <p>A daily check-in where I type what's on my mind and what I learned, saved as a log.</p>
          <p>A simple tracker for people I want to keep up with.</p>
        </div>
      </section>
      <section className="site-row toward">
        <div>
          <h2>What I'm building toward</h2>
          <p className="kicker">Intended workflow, not live yet</p>
        </div>
        <ol>
          <li><span>1</span><p>Talk or type to ACC about what's on your mind.</p></li>
          <li><span>2</span><p>It suggests post drafts in your voice, plus posts in your niche worth replying to, with a reply draft as a starting point.</p></li>
          <li><span>3</span><p>You edit everything and post on X yourself. ACC opens X with your text ready, and it never posts on its own.</p></li>
          <li><span>4</span><p>It keeps track of the people you're talking to and reminds you to follow up.</p></li>
        </ol>
      </section>
      <section className="site-row">
        <h2>Where it's going</h2>
        <p>The bigger goal is to help someone go from no idea to their first income online, by posting the right things and reaching the right people. That means finding your thing, posting about it, reaching the right people, making an offer and turning that attention into sales. V1 starts with posting and reaching people. The rest comes later.</p>
      </section>
      <section className="site-row stage">
        <h2>Stage</h2>
        <p>Very early and private. X only, English only, built in public.</p>
      </section>
      <footer className="site-foot">
        <h2>Follow the build on X</h2>
        <p>x.com/VaibhavCreates</p>
        <a className="btn primary" href="https://x.com/VaibhavCreates">Follow the build on X</a>
      </footer>
    </>
  );
}
