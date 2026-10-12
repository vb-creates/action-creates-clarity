# Repository Guidelines

## Project Structure & Module Organization

Action Creates Clarity is a single-user local web app. `run.py` starts the Python server. `src/server.py` owns HTTP routes; `src/db.py` owns SQLite persistence; `src/processing.py` contains the AI prompt, output schema, validation, and offline fallback. `src/config.py` reads environment configuration.

The browser interface lives in `src/static/`: `index.html`, `app.js`, `styles.css`, and `icon.svg`. Development examples are in `data-samples/`; regression tests are in `tests/`. Private databases are created in the ignored `data/` directory.

## Build, Test, and Development Commands

- `python run.py`: serve the app at `http://127.0.0.1:8000`.
- `python run.py --port 8001 --db data/dev.sqlite3`: use a separate development database.
- `python -m unittest discover -s tests -v`: run regression and HTTP tests.
- `python tools/check.py`: check Python/JSON syntax and JavaScript syntax when Node.js is installed.

Python 3.11+ is required. No dependencies, lockfile, or frontend build step are needed. Restart after Python changes; refresh after UI changes. Document toolchain changes in `README.md`.

## Coding Style & Naming Conventions

Follow `.editorconfig`: four spaces for Python, two for frontend files, UTF-8, and final newlines. Use `snake_case` in Python and `camelCase` in JavaScript. Keep SQL parameterized and escape user/generated content before inserting HTML. No external formatter or linter is required.

## Testing Guidelines

Use standard-library `unittest`, files named `test_*.py`, and behavior-focused methods. Add regressions for persistence, processing, and input-boundary changes. Tests use temporary databases and mocked AI calls; never call paid providers in tests. No numeric coverage threshold is configured.

## Commit & Pull Request Guidelines

No Git history is available yet. Use focused, imperative subjects such as `Preserve sessions after provider failure`. PRs should describe behavior changes, link relevant issues, report validation and limitations, and include screenshots for visible UI changes.

## Security & Configuration

Save raw thoughts before processing; never overwrite or delete original sessions. Commit outputs and source-linked memory atomically. Preserve prior beliefs and label offline outputs. Select only supplied networking candidates. Keep `.env`, credentials, and databases out of Git. Prefer a separate database for examples.
