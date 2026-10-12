"""Static regressions for the additive BUILD V2 Phase 1 browser route."""

import unittest
from pathlib import Path


ROOT = Path(__file__).resolve().parents[1]


class BuildUiTests(unittest.TestCase):
    def test_build_route_is_independent_and_starts_a_persistent_exploration(self):
        script = (ROOT / "src" / "static" / "app.js").read_text(encoding="utf-8")
        self.assertIn('path === "build" || path.startsWith("build/project/")', script)
        self.assertIn('api("/api/build/explorations", { method: "POST", body: "{}" })', script)
        self.assertIn('api("/api/build/projects")', script)
        self.assertIn('What are you currently trying to build?', script)

    def test_project_creation_is_explicit_and_project_metadata_is_editable(self):
        script = (ROOT / "src" / "static" / "app.js").read_text(encoding="utf-8")
        self.assertIn('Create a dedicated workspace', script)
        self.assertIn('api("/api/build/projects", { method: "POST"', script)
        self.assertIn('Create workspace', script)
        self.assertIn('build-project-settings-form', script)
        self.assertIn('/api/build/projects/${encodeURIComponent(project.id)}', script)

    def test_build_navigation_is_available_without_a_daily_session(self):
        index = (ROOT / "src" / "static" / "index.html").read_text(encoding="utf-8")
        self.assertIn('href="#build" data-nav="build"', index)


if __name__ == "__main__":
    unittest.main()
