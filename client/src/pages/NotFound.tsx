import { useEffect } from "react";
import { useLocation } from "wouter";

const NOT_FOUND_PATH = "/404";

export default function NotFound() {
  const [, setLocation] = useLocation();

  useEffect(() => {
    const robots = document.createElement("meta");
    robots.name = "robots";
    robots.content = "noindex";
    document.head.appendChild(robots);
    if (window.location.pathname.replace(/\/$/, "") !== NOT_FOUND_PATH) {
      window.location.replace(NOT_FOUND_PATH);
    }
    return () => robots.remove();
  }, []);

  return (
    <div className="min-h-screen w-full flex items-center justify-center bg-black text-white font-grotesk">
      <div className="text-center px-6">
        <h1 className="font-doto text-5xl">404</h1>
        <p className="mt-3 text-sm text-neutral-400">Page not found</p>
        <button
          type="button"
          onClick={() => setLocation("/")}
          className="mt-6 min-h-[44px] px-6 shar-pill-on text-sm"
        >
          Open Shar
        </button>
      </div>
    </div>
  );
}
