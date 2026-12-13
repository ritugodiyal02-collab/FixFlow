import unittest
import os
from fastapi.testclient import TestClient

# Mock the database and other dependencies if necessary, 
# but for CORS we just need to see if the middleware responds correctly.
# We can use the real app and just hit the /health endpoint.

from app.main import app

class TestCORS(unittest.TestCase):
    def setUp(self):
        self.client = TestClient(app)

    def test_cors_preflight_allowed_origin(self):
        origin = "https://fixflow-7861.ai.studio"
        response = self.client.options(
            "/api/jobs",
            headers={
                "Origin": origin,
                "Access-Control-Request-Method": "GET",
                "Access-Control-Request-Headers": "Content-Type",
            },
        )
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.headers.get("access-control-allow-origin"), origin)
        self.assertEqual(response.headers.get("access-control-allow-credentials"), "true")

    def test_cors_get_allowed_origin(self):
        origin = "https://fixflow-7861.ai.studio"
        response = self.client.get(
            "/health",
            headers={"Origin": origin},
        )
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.headers.get("access-control-allow-origin"), origin)

    def test_cors_disallowed_origin(self):
        origin = "https://malicious-site.com"
        response = self.client.get(
            "/health",
            headers={"Origin": origin},
        )
        # FastAPI's CORSMiddleware does not return the header if the origin is not allowed
        self.assertIsNone(response.headers.get("access-control-allow-origin"))

    def test_cors_env_var_override(self):
        import importlib
        import app.main
        
        old_env = os.environ.get("CORS_ALLOWED_ORIGINS")
        try:
            os.environ["CORS_ALLOWED_ORIGINS"] = "https://custom-origin.com, https://another-origin.com"
            importlib.reload(app.main)
            from app.main import app as reloaded_app
            
            client = TestClient(reloaded_app)
            
            # Check first custom origin
            origin = "https://custom-origin.com"
            response = client.get("/health", headers={"Origin": origin})
            self.assertEqual(response.headers.get("access-control-allow-origin"), origin)
            
            # Check second custom origin
            origin = "https://another-origin.com"
            response = client.get("/health", headers={"Origin": origin})
            self.assertEqual(response.headers.get("access-control-allow-origin"), origin)
            
            # Verify default is NOT there anymore if env var is set
            origin = "https://fixflow-7861.ai.studio"
            response = client.get("/health", headers={"Origin": origin})
            self.assertIsNone(response.headers.get("access-control-allow-origin"))
        finally:
            if old_env is not None:
                os.environ["CORS_ALLOWED_ORIGINS"] = old_env
            else:
                os.environ.pop("CORS_ALLOWED_ORIGINS", None)
            # Restore original app state for other tests if they run in the same process
            importlib.reload(app.main)

if __name__ == "__main__":
    unittest.main()
