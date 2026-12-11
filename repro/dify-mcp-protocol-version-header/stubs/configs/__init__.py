class _C:
    HTTP_REQUEST_NODE_SSL_VERIFY = True
    SSRF_PROXY_ALL_URL = None
    SSRF_PROXY_HTTP_URL = None
    SSRF_PROXY_HTTPS_URL = None
    class project:
        version = "main"
    def __getattr__(self, name):
        return None
dify_config = _C()
