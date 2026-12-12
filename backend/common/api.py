from rest_framework.exceptions import APIException
from rest_framework.views import APIView


class Conflict(APIException):
    status_code = 409
    default_detail = "The operation conflicts with the current state."


class Gone(APIException):
    status_code = 410
    default_detail = "This room has expired or closed."


class PublicAPIView(APIView):
    permission_classes = []
