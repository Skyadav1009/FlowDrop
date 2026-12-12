from django.conf import settings
from django.contrib.auth import authenticate
from django.db import IntegrityError, transaction
from drf_spectacular.utils import extend_schema
from rest_framework.exceptions import AuthenticationFailed, PermissionDenied, ValidationError
from rest_framework.response import Response
from rest_framework.views import APIView
from rest_framework_simplejwt.exceptions import TokenError
from rest_framework_simplejwt.serializers import TokenRefreshSerializer
from rest_framework_simplejwt.tokens import RefreshToken

from common.api import PublicAPIView
from .serializers import AccessSerializer, LoginSerializer, RegisterSerializer, UserSerializer

COOKIE_NAME = "flowdrop_refresh"
COOKIE_PATH = "/api/v1/auth/"


def cookie_response(access, refresh, status=200):
    response = Response({"access": access}, status=status)
    response["Cache-Control"] = "no-store"
    response.set_cookie(
        COOKIE_NAME, refresh, httponly=True, secure=not settings.DEBUG,
        samesite="Strict", path=COOKIE_PATH, max_age=int(RefreshToken.lifetime.total_seconds()),
    )
    return response


def tokens_for(user, status=200):
    token = RefreshToken.for_user(user)
    return cookie_response(str(token.access_token), str(token), status)


class AuthView(PublicAPIView):
    authentication_classes = []
    throttle_scope = "auth"

    def get_authenticate_header(self, request):
        return 'Bearer realm="flowdrop"'

    def initial(self, request, *args, **kwargs):
        super().initial(request, *args, **kwargs)
        # Browser clients use a same-origin API proxy. Check Origin before
        # changing authentication cookies, including on login.
        origin = request.headers.get("Origin")
        if origin not in settings.CORS_ALLOWED_ORIGINS:
            raise PermissionDenied("This origin cannot change authentication cookies.")


class RegisterView(AuthView):
    @extend_schema(request=RegisterSerializer, responses={201: AccessSerializer})
    def post(self, request):
        serializer = RegisterSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        try:
            with transaction.atomic():
                user = serializer.save()
        except IntegrityError as exc:
            raise ValidationError({"username": "This username is already in use."}) from exc
        return tokens_for(user, 201)


class LoginView(AuthView):
    @extend_schema(request=LoginSerializer, responses=AccessSerializer)
    def post(self, request):
        serializer = LoginSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        user = authenticate(request, **serializer.validated_data)
        if user is None:
            raise AuthenticationFailed("Check your username and password.")
        return tokens_for(user)


class RefreshView(AuthView):
    @extend_schema(request=None, responses=AccessSerializer)
    def post(self, request):
        raw = request.COOKIES.get(COOKIE_NAME)
        if not raw:
            raise AuthenticationFailed("You are signed out.")
        serializer = TokenRefreshSerializer(data={"refresh": raw})
        try:
            serializer.is_valid(raise_exception=True)
        except TokenError as exc:
            raise AuthenticationFailed("Your session expired. Sign in again.") from exc
        return cookie_response(serializer.validated_data["access"], serializer.validated_data["refresh"])


class LogoutView(AuthView):
    @extend_schema(request=None, responses={204: None})
    def post(self, request):
        raw = request.COOKIES.get(COOKIE_NAME)
        if raw:
            try:
                RefreshToken(raw).blacklist()
            except TokenError:
                pass
        response = Response(status=204)
        response["Cache-Control"] = "no-store"
        response.delete_cookie(COOKIE_NAME, path=COOKIE_PATH, samesite="Strict")
        return response


class ProfileView(APIView):
    @extend_schema(responses=UserSerializer)
    def get(self, request):
        return Response(UserSerializer(request.user).data)
