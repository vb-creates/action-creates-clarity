"""One existing-app HTTP contract; no implicit migration or research on GET."""
import re


def get_route(service,path):
    if not service.installed():raise RuntimeError("Contextual LEARN storage is not activated for this owner.")
    if path=="/api/learn/context":return {"activities":service.list(),"availability":service.availability()}
    if path=="/api/learn/context/sources":return service.sources()
    if path=="/api/learn/context/references":return service.references()
    match=re.fullmatch(r"/api/learn/context/sources/(brain_dump|build)/([A-Za-z0-9_-]{1,80})",path)
    if match:return service.source_messages(*match.groups())
    match=re.fullmatch(r"/api/learn/context/activities/([A-Za-z0-9_-]{1,80})",path)
    if match:return service.get(match[1])
    raise KeyError("Contextual LEARN route not found")


def post_route(service,path,data):
    if not service.installed():raise RuntimeError("Contextual LEARN storage is not activated for this owner.")
    if path=="/api/learn/context/ask":return service.value.ask(data)
    match=re.fullmatch(r"/api/learn/context/activities/([A-Za-z0-9_-]{1,80})/(ask|answer-prepare|answer|feedback)",path)
    if match:
        return getattr(service.value,{"ask":"follow_up","answer-prepare":"prepare","answer":"answer","feedback":"feedback"}[match[2]])(match[1],data)
    if path=="/api/learn/context/preview":return service.preview(data)
    if path=="/api/learn/context":return service.create(data)
    match=re.fullmatch(r"/api/learn/context/activities/([A-Za-z0-9_-]{1,80})/(permission|events|prepare|research|handoff)",path)
    if not match:raise KeyError("Contextual LEARN mutation route not found")
    identity,operation=match.groups()
    return getattr(service,{"permission":"authorize","events":"record","prepare":"prepare","research":"run","handoff":"handoff"}[operation])(identity,data)
