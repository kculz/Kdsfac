export function authLayout({
  step,
  title,
  description,
  content,
}: {
  step: string;
  title: string;
  description: string;
  content: string;
}) {
  return `<section class="auth-layout">
    <aside class="auth-story">
      <div class="brand-lockup">
        <span class="brand-symbol">K</span>
        <span>KDSFAC <small>KITCHEN</small></span>
      </div>
      <div class="story-copy">
        <p class="eyebrow">A calmer kitchen starts here</p>
        <h1>Every order.<br><span>In its place.</span></h1>
        <p>One clear view for your team, your stations and the service ahead.</p>
      </div>
      <div class="story-footer">
        <span class="story-index">01</span>
        <div>
          <strong>Independent by design</strong>
          <span>Securely connected to your KDS workspace</span>
        </div>
      </div>
      <div class="story-orbit orbit-one"></div>
      <div class="story-orbit orbit-two"></div>
    </aside>
    <div class="auth-panel">
      <div class="auth-card">
        <div class="auth-step">
          <span>${step}</span>
          <span class="secure-label"><i></i> Secure setup</span>
        </div>
        <h2>${title}</h2>
        <p class="auth-description">${description}</p>
        ${content}
      </div>
      <p class="auth-footnote"><span>●</span> Your kitchen data stays within your KDS workspace.</p>
    </div>
  </section>`;
}
