from uuid import uuid4

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.database import get_db
from app.core.security import (
    create_access_token,
    get_current_user,
    hash_password,
    verify_password,
)
from app.models.entities import User, Workspace
from app.schemas.api import AuthResponse, LoginRequest, RegisterRequest, UserResponse

router = APIRouter(prefix="/auth", tags=["auth"])


@router.post("/register", response_model=AuthResponse, status_code=status.HTTP_201_CREATED)
async def register(payload: RegisterRequest, db: AsyncSession = Depends(get_db)):
    existing = await db.execute(select(User).where(User.email == payload.email.lower()))
    if existing.scalar_one_or_none():
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Email is already registered",
        )

    user = User(
        email=payload.email.lower(),
        password_hash=hash_password(payload.password),
        full_name=payload.full_name,
        is_guest=False,
    )
    db.add(user)
    await db.flush()

    default_ws = Workspace(
        user_id=user.id,
        name="My Analytics Workspace",
        description="Default workspace for documents and CSV analytics.",
    )
    db.add(default_ws)
    await db.commit()
    await db.refresh(user)

    token = create_access_token(user.id)
    return AuthResponse(access_token=token, user=UserResponse.model_validate(user))


@router.post("/login", response_model=AuthResponse)
async def login(payload: LoginRequest, db: AsyncSession = Depends(get_db)):
    result = await db.execute(select(User).where(User.email == payload.email.lower()))
    user = result.scalar_one_or_none()
    if not user or not verify_password(payload.password, user.password_hash):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid email or password",
        )
    token = create_access_token(user.id)
    return AuthResponse(access_token=token, user=UserResponse.model_validate(user))


@router.post("/guest", response_model=AuthResponse)
async def guest_login(db: AsyncSession = Depends(get_db)):
    """One-click guest session with a starter workspace for portfolio reviewers."""
    guest_id = uuid4().hex[:8]
    user = User(
        email=f"guest-{guest_id}@insightdock.demo",
        password_hash=hash_password(uuid4().hex),
        full_name=f"Guest Reviewer ({guest_id})",
        is_guest=True,
    )
    db.add(user)
    await db.flush()

    workspace = Workspace(
        user_id=user.id,
        name="Demo Business Workspace",
        description="Upload PDF reports and CSV sales datasets to try hybrid AI analysis.",
    )
    db.add(workspace)
    await db.commit()
    await db.refresh(user)

    token = create_access_token(user.id)
    return AuthResponse(access_token=token, user=UserResponse.model_validate(user))


@router.get("/me", response_model=UserResponse)
async def me(current_user: User = Depends(get_current_user)):
    return UserResponse.model_validate(current_user)
