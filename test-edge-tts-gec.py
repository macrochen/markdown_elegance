from edge_tts.drm import DRM
from edge_tts.constants import WSS_HEADERS
print("GEC:", DRM.generate_sec_ms_gec())
print("HEADERS:", DRM.headers_with_muid(WSS_HEADERS))
