from fastapi import APIRouter, FastAPI
from fastapi.middleware.cors import CORSMiddleware
from starlette.middleware.sessions import SessionMiddleware

from pushikoo.api.v1 import oauth_router as v1_oauth_router
from pushikoo.api.v1 import router as v1_router
from pushikoo.util.setting import settings

router = APIRouter()
router.include_router(v1_oauth_router)
router.include_router(v1_router)

app = FastAPI()
app.include_router(router)

app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.all_cors_origins,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)
app.add_middleware(
    SessionMiddleware,
    secret_key=(settings.SSO_CLIENT_SECRET or "dev-secret"),
)
