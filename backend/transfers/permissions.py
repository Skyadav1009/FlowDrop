from rest_framework.permissions import BasePermission

from .services import membership


class RoomCapability(BasePermission):
    def has_permission(self, request, view):
        view.member = membership(
            view.kwargs["room_id"], request.headers.get("X-Room-Token"),
            approved=getattr(view, "requires_approval", False),
        )
        return True
