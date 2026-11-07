"""Explicit request-local ownership. No fallback, cross-file lookup or implicit primary."""
import contextvars
from dataclasses import dataclass,field
from .owner_config import validate_manifest,digest
from .owner_database import ApprovedOwnerDatabase,DRAFT_TABLES
from .native_brain_dump import NativeBrainDumpStore
from .writing_format_storage import readiness

@dataclass
class StorageOwner:
    id:str
    label:str
    role:str
    db:object
    _native:object=field(default=None,init=False,repr=False)

    @property
    def permissions(self):return frozenset(getattr(self.db,"permissions",()))

    def capabilities(self):
        tables=getattr(self.db,"tables",frozenset())
        drafts=bool(set(DRAFT_TABLES)&set(tables))
        formats = readiness(tables, getattr(self.db, "writing_features", {}))
        full_writing = formats["short"]
        return {"storage_owner":self.id,"role":self.role,"owner_routing":True,
                "native_brain_dump":self.role=="native","native_storage_owner":self.id if self.role=="native" else None,
                "native_same_store_writing":self.role=="native" and full_writing,
                "native_write":"native_write" in self.permissions,
                "build_read":self.role=="history","build_mutations":False,"legacy_read_only":True,
                "writing":drafts,"writing_workspace":"full" if full_writing else "history" if drafts else "unavailable",
                "writing_write":"writing_write" in self.permissions,
                "long_storage":formats["long"],"newsletter_storage":formats["newsletter"],
                "reading":bool(getattr(self.db,"reading_storage_enabled",False)),
                "reading_write":"reading_write" in self.permissions,
                "contextual_learn":bool(getattr(self.db,"contextual_learn_storage",False)),
                "contextual_learn_write":"learn_context_write" in self.permissions,
                "project_context":bool(getattr(self.db,"project_context_storage",False)),
                "project_context_write":"project_context_write" in self.permissions,
                "project_history":bool(getattr(self.db,"project_history_storage",False)),
                "project_history_write":"project_history_write" in self.permissions,
                "providers":False,"connected_ingestion":False}

    @property
    def native(self):
        if self.role!="native":raise PermissionError("Select a declared native owner.")
        if self._native is None:self._native=NativeBrainDumpStore(self.db,owner=self.id)
        return self._native

class OwnerRegistry:
    def __init__(self,manifest,owners):
        self.manifest=validate_manifest(manifest)
        self.owners={o.id:o for o in owners}
        if set(self.owners)!={s["id"] for s in manifest["owners"]}:raise ValueError("All four explicit owners must be bound.")
        for spec in manifest["owners"]:
            owner=self.owners[spec["id"]]
            if owner.role!=spec["role"] or str(owner.db.path.absolute())!=spec["source"]:
                raise ValueError("A bound owner does not match its configured source/role.")
        identities=[tuple(o.db._identity) for o in owners if hasattr(o.db,"_identity")]
        if len(identities)!=len(set(identities)):raise ValueError("Owner sources must be physically distinct files.")
        self.selected=contextvars.ContextVar("acc_selected_storage_owner",default=None)

    @classmethod
    def open_approved(cls,manifest):
        manifest=validate_manifest(manifest)
        return cls(manifest,[StorageOwner(s["id"],s["label"],s["role"],ApprovedOwnerDatabase(s)) for s in manifest["owners"]])

    def catalog(self):
        return {"primary_owner":self.manifest["primary_owner"],"default_selection":None,"manifest_sha256":digest(self.manifest),
                "owners":[{"id":o.id,"label":o.label,"role":o.role} for o in self.owners.values()]}

    def require(self):
        key=self.selected.get()
        if key is None or key not in self.owners:raise PermissionError("Select an explicit storage owner first.")
        return self.owners[key]

    def select(self,headers):
        stamps=headers.get_all("X-ACC-Ownership-Manifest",[])
        if len(stamps)!=1 or stamps[0]!=digest(self.manifest):
            raise PermissionError("Owner manifest changed or was not explicitly selected. Reload the owner selection.")
        values=headers.get_all("X-ACC-Storage-Owner",[])
        if len(values)!=1 or values[0] not in self.owners:
            raise PermissionError("Choose one known storage owner; no primary/evaluation fallback is permitted.")
        return self.selected.set(values[0])

class OwnerDatabaseProxy:
    def __init__(self,registry):self.registry=registry
    def __getattr__(self,name):return getattr(self.registry.require().db,name)

class NativeOwnerProxy:
    def __init__(self,registry):self.registry=registry
    def __getattr__(self,name):return getattr(self.registry.require().native,name)
