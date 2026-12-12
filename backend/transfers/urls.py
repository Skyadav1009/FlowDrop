from django.urls import path

from .views import (
    CreateRoomView, DecisionView, FileSkipView, FileUpdateView, HealthView, HistoryDeleteView,
    HistoryView, IceView, JoinRoomView, RoomView, TransferActionView, TransferRoomView,
)

room = "rooms/<uuid:room_id>/"
transfer = room + "transfers/<uuid:transfer_id>/"
urlpatterns = [
    path("health/", HealthView.as_view()),
    path("rooms/", CreateRoomView.as_view()),
    path("rooms/join/", JoinRoomView.as_view()),
    path(room, RoomView.as_view()),
    path(room + "decision/", DecisionView.as_view()),
    path(room + "ice-servers/", IceView.as_view()),
    path(transfer, TransferRoomView.as_view()),
    path(transfer + "files/", FileUpdateView.as_view()),
    path(transfer + "files/<uuid:file_id>/skip/", FileSkipView.as_view()),
    path(transfer + "actions/<str:action>/", TransferActionView.as_view()),
    path("history/", HistoryView.as_view()),
    path("history/<uuid:transfer_id>/", HistoryDeleteView.as_view()),
]
