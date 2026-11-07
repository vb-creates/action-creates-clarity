"""Bounded private mode using the existing ACC routes and UI; no demo providers."""
import re
from urllib.parse import urlparse

GET_READING = re.compile(r"/api/learn/reading(?:/[A-Za-z0-9_-]{1,80}|/recommendations/[A-Za-z0-9_-]{1,80})?")
POST_READING = re.compile(r"/api/learn/reading(?:/[A-Za-z0-9_-]{1,80}/events|/sources/[A-Za-z0-9_-]{1,80}/permission)?")
STATUS = {"mode": "private-offline", "posts": True, "reading": True,
          "native_brain_dump_continuation": False, "build_mutations": False,
          "providers": False, "connected_ingestion": False}


def make_handler(db, *, native_brain_dump=None):
    from src.server import make_handler as application_handler
    from src.writing_generation import WritingGeneration
    from src.writing_long import LongPosts
    from src.newsletter import Newsletter
    from tools.serve_shared_writing import make_handler as restricted_handler

    generation, long_posts, newsletter = WritingGeneration(db), LongPosts(db), Newsletter(db)
    application = application_handler(db, generation, long_posts, newsletter, native_brain_dump=native_brain_dump)
    restricted = restricted_handler(db, generation=generation, long_posts=long_posts, newsletter=newsletter,
        evaluation_notice="Private local ACC: saved writing and LEARN reading are enabled. AI generation, ingestion, "
                          "BUILD changes are disabled. Native V2 requires an explicitly enabled owner; legacy history stays separate.")

    class Handler(restricted):
        def respond(self, status, payload, content_type="application/json; charset=utf-8"):
            if isinstance(payload, dict) and payload.get("scope") == "posts-writing-only":
                from src.reading import ReadingStore
                payload = {**payload, "scope": "posts-reading-and-native-v2" if native_brain_dump else "posts-writing-and-reading-only",
                           "reading_activities": ReadingStore(db).export(),
                           "brain_dump_v2": {"owner": native_brain_dump.owner, **native_brain_dump.export_brain_dump()} if native_brain_dump else None,
                           "notice": "Scoped export from the explicitly selected owners; BUILD and connected-source records are excluded."}
            return super().respond(status, payload, content_type)

        def do_GET(self):
            if not self.safe_origin():
                return self.respond(403, {"error": "Local access only"})
            path = urlparse(self.path).path
            if path == "/api/private-status":
                return self.respond(200, {**STATUS, "native_brain_dump_continuation": native_brain_dump is not None, "native_storage_owner": native_brain_dump.owner if native_brain_dump else None})
            if path in {"/api/capabilities", "/brain-dump.js", "/native-brain-dump.js", "/discoveries.js"} or (native_brain_dump is not None and path.startswith("/api/brain-dump/")):
                return application.do_GET(self)
            if GET_READING.fullmatch(path) or path == "/api/learn" or re.fullmatch(r"/api/learn/[A-Za-z0-9_-]{1,80}", path):
                return application.do_GET(self)
            return super().do_GET()

        def mutate(self):
            if not self.safe_origin():
                return self.respond(403, {"error": "Local access only"})
            if self.command == "POST" and native_brain_dump is not None and (re.fullmatch(r"/api/brain-dump/threads(?:/[A-Za-z0-9_-]{1,80}/(?:turns|retry|pause|reopen|recover))?", urlparse(self.path).path) or re.fullmatch(r"/api/brain-dump/discoveries/[A-Za-z0-9_-]{1,80}/review", urlparse(self.path).path)):
                return application.mutate(self)
            if self.command == "POST" and POST_READING.fullmatch(urlparse(self.path).path):
                return application.mutate(self)
            return super().mutate()
    return Handler
