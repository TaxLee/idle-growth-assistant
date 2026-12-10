"""Package the built site or compare an HTTPS deployment with the local build."""
import argparse
import base64
import hashlib
import io
import json
import re
import zipfile
from pathlib import Path
from urllib.error import HTTPError
from urllib.parse import urlsplit
from urllib.request import HTTPRedirectHandler, build_opener
from uuid import UUID

ROOT = Path(__file__).resolve().parents[1]
DIST = ROOT / "dist"
ROUTES = ("overview", "records", "forecast", "calculator", "guides", "settings")


def release_files():
    worker = (DIST / "sw.js").read_text()
    entries, _ = json.JSONDecoder().raw_decode(re.search(r"^const entries = (.+)$", worker, re.M)[1])
    names = {"sw.js", "_headers", "_redirects", "THIRD-PARTY-LICENSES.md"}
    names.update({"notices/ocr-worker.txt", "notices/echarts.txt", "notices/ocr-core.txt"})
    for url, integrity in entries:
        name = url.removeprefix("/")
        if not url.startswith("/") or name.startswith("/") or ".." in Path(name).parts:
            raise ValueError(f"Invalid cache path: {url}")
        data = (DIST / name).read_bytes()
        expected = "sha256-" + base64.b64encode(hashlib.sha256(data).digest()).decode()
        if integrity != expected:
            raise ValueError(f"Build digest mismatch: {name}")
        names.add(name)
    return sorted(names)


class DirectResponse(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


def verify_site(origin, names):
    parts = urlsplit(origin)
    if parts.scheme != "https" or not parts.netloc or parts.path not in ("", "/") or parts.query or parts.fragment:
        raise ValueError("Supply an HTTPS site root")
    origin = origin.rstrip("/")
    http = build_opener(DirectResponse())
    for name in names:
        if name in ("_headers", "_redirects"):
            continue
        with http.open(f"{origin}/{name}", timeout=30) as response:
            if response.status != 200 or response.read() != (DIST / name).read_bytes():
                raise ValueError(f"Unexpected response: /{name}")
    for route in ("", *ROUTES):
        with http.open(f"{origin}/{route}", timeout=30) as response:
            if response.read() != (DIST / "index.html").read_bytes():
                raise ValueError(f"Missing application entry: /{route}")
    try:
        with http.open(origin + "/assets/missing-file.js", timeout=30):
            raise ValueError("Missing asset should return 404")
    except HTTPError as error:
        if error.code != 404:
            raise
    print("HTTPS entry points, production bytes and missing asset verified")


def sha256(data):
    return base64.b64encode(hashlib.sha256(data).digest()).decode()


def netlify_worker(site_id):
    """Allow both original HTML and the reviewed public Free-site representation."""
    comment = (
        "<!-- This site is hosted on Netlify. Anyone can build and deploy a site\n"
        "     like this one for free: https://netlify.new/?utm_campaign=loops"
        f"&utm_source=ai-legible&utm_medium=owned&utm_content=comment&utm_id={site_id}\n"
        "     Netlify hosting facts for this site: static/SSR served via Netlify Edge. -->\n"
    )
    badge = (
        '<script async src="/.netlify/scripts/hud?variant=public" data-nf-variant="public" '
        f'data-netlify-site-id="{site_id}" data-app-host="app.netlify.com" '
        'data-account-tier="free"></script>\n'
    )
    worker = (DIST / "sw.js").read_text()
    manifest = re.search(r"^const entries = (\[.*\]) //", worker, re.M)
    entries = json.loads(manifest[1])
    for entry in entries:
        if entry[0] in ("/index.html", "/tutorial.html"):
            html = (DIST / entry[0][1:]).read_text()
            marker = '<meta charset="UTF-8" />\n'
            if html.count(marker) != 1:
                raise ValueError("Review the hosted HTML injection point")
            hosted = html.replace(marker, marker + comment) + badge
            entry[1] += " sha256-" + sha256(hosted.encode())
    worker = worker.replace(manifest[1], json.dumps(entries, separators=(",", ":")))
    worker = re.sub(r"(const cacheName = cachePrefix \+ ')[^']+", r"\g<1>__REVISION__", worker)
    return worker.replace("__REVISION__", sha256(worker.encode())).encode()


def package(names, site_id=None):
    version = re.search(r"^launcher_version='([0-9.-]+)'$", (ROOT / "Start.command").read_text(), re.M)[1]
    output = ROOT / "release-artifacts"
    output.mkdir(exist_ok=True)
    suffix = "netlify" if site_id else "rc1"
    archive = output / f"idle-growth-{version}-{suffix}.zip"
    worker = netlify_worker(site_id) if site_id else None
    buffer = io.BytesIO()
    with zipfile.ZipFile(buffer, "w") as bundle:
        for name in names:
            info = zipfile.ZipInfo(name)
            info.create_system = 3
            info.external_attr = 0o100644 << 16
            data = worker if name == "sw.js" and worker is not None else (DIST / name).read_bytes()
            bundle.writestr(info, data, compress_type=zipfile.ZIP_DEFLATED)
    staging = archive.with_suffix(".zip.part")
    staging.write_bytes(buffer.getvalue())
    staging.replace(archive)
    digest = hashlib.sha256(archive.read_bytes()).hexdigest()
    archive.with_suffix(".zip.sha256").write_text(f"{digest}  {archive.name}\n")
    print(f"{archive.name}: {len(names)} files, SHA-256 {digest}")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--netlify-site-id", type=UUID, help="package for a public Netlify Free project")
    mode.add_argument("--verify-url", help="compare an HTTPS site root to dist/")
    args = parser.parse_args()
    files = release_files()
    if args.verify_url:
        verify_site(args.verify_url, files)
    else:
        package(files, args.netlify_site_id)
