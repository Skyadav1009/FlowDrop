from django.urls import path

from .consumers import RoomConsumer

urlpatterns = [path("ws/rooms/<uuid:room_id>/", RoomConsumer.as_asgi())]
