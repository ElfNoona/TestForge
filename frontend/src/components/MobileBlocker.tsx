import React, { useEffect, useState } from 'react';

export default function MobileBlocker({ children }: { children: React.ReactNode }) {
  const [isMobile, setIsMobile] = useState(false);

  useEffect(() => {
    function checkMobile() {
      const userAgent = navigator.userAgent.toLowerCase();
      const isMobileDevice = /android|webos|iphone|ipad|ipod|blackberry|windows phone/i.test(userAgent);
      const isSmallScreen = window.innerWidth <= 768;
      
      setIsMobile(isMobileDevice || isSmallScreen);
    }

    checkMobile();
    window.addEventListener('resize', checkMobile);
    return () => window.removeEventListener('resize', checkMobile);
  }, []);

  if (isMobile) {
    return (
      <div style={{
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'center',
        height: '100vh',
        width: '100vw',
        background: 'var(--color-bg-deep, #0f172a)',
        color: 'var(--color-text-strong, #f8fafc)',
        fontFamily: 'var(--font-sans, system-ui, sans-serif)',
        padding: '2rem',
        textAlign: 'center'
      }}>
        <div style={{ marginBottom: '2rem', display: 'flex', justifyContent: 'center' }}>
          <svg width="64" height="64" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" style={{ color: 'var(--color-danger, #ef4444)' }}>
            <rect x="5" y="2" width="14" height="20" rx="2" ry="2"></rect>
            <line x1="12" y1="18" x2="12.01" y2="18"></line>
            <path d="M3 3l18 18"></path>
          </svg>
        </div>
        <h1 style={{ fontSize: '1.5rem', fontWeight: 600, marginBottom: '1rem' }}>Access Restricted</h1>
        <p style={{ fontSize: '1rem', color: 'var(--color-muted, #94a3b8)', maxWidth: '400px', lineHeight: 1.5 }}>
          This website is not accessible on your current device. Please use a desktop or laptop computer to access the exam platform.
        </p>
      </div>
    );
  }

  return <>{children}</>;
}
