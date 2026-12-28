"""Build the offline organization index from public program rosters. Run with backend Python."""
import html
import json
import re
from pathlib import Path
from urllib.parse import urlsplit

import httpx

OUTPUT = Path(__file__).resolve().parents[1] / "backend/app/services/program_history.json"
YEARS = range(2022, 2027)

# Reviewed GSoC aliases where the roster links to a project subdirectory.
GSOC_ALIASES = {
    "boa": "boa-dev", "cgal-project": "cgal", "criu": "checkpoint-restore", "cvat": "cvat-ai",
    "django-software-foundation-8o": "django", "graphite": "graphiteeditor", "jabref-ev": "jabref",
    "the-julia-language": "julialang", "the-libreswan-project": "libreswan",
    "llvm-compiler-infrastructure": "llvm", "mixxx": "mixxxdj", "nixos-foundation": "nixos",
    "openms-inc": "openms", "openrefine-j0": "openrefine", "oppia-foundation": "oppia",
    "reactos-foundation": "reactos", "the-rust-foundation": "rust-lang", "stdlib": "stdlib-js",
    "swift": "swiftlang", "tensorflow-d1": "tensorflow", "sw360": "eclipse-sw360",
}

# Explicit project -> GitHub owner mappings. Avoid crediting umbrella members
# with every appearance of the parent and avoid fuzzy matches or personal repos.
LFX = {
    "apicurio registry": "apicurio", "antrea": "antrea-io", "cartography": "cartography-cncf",
    "chaos mesh": "chaos-mesh", "cloud native buildpacks": "buildpacks", "cortex": "cortexproject",
    "envoy gateway": "envoyproxy", "flatcar container linux": "flatcar", "flux": "fluxcd",
    "fluid": "fluid-cloudnative", "hami": "project-hami", "harbor": "goharbor",
    "inspektor gadget": "inspektor-gadget", "jaeger": "jaegertracing", "karmada": "karmada-io",
    "kcl": "kcl-lang", "kmesh": "kmesh-net", "knative functions": "knative", "konveyor ai": "konveyor",
    "koordinator": "koordinator-sh", "krkn": "krkn-chaos", "k8sgpt": "k8sgpt-ai",
    "litmuschaos": "litmuschaos", "lima": "lima-vm", "nats": "nats-io",
    "opentelemetry": "open-telemetry", "oras": "oras-project", "pipecd": "pipe-cd",
    "thanos": "thanos-io", "thanos compactor": "thanos-io", "tuf": "theupdateframework",
    "the update framework (tuf)": "theupdateframework",
    "vitess": "vitessio", "volcano": "volcano-sh", "wasmedge runtime": "wasmedge",
}
OUTREACHY = {
    "asf": "apache", "cncf opentelemetry": "open-telemetry", "creative commons": "creativecommons",
    "common workflow language": "common-workflow-language", "chris project": "fnndsc",
    "eclipse adoptium": "adoptium", "eclipse vert.x": "eclipse-vertx",
    "ersilia open source initiative": "ersilia-os", "galaxy community": "galaxyproject",
    "humanitarian openstreetmap team": "hotosm", "llvm": "llvm", "matrix": "matrix-org",
    "metal3": "metal3-io", "moja global": "moja-global", "networkx": "networkx",
    "open information security foundation": "oisf", "palisadoes foundation": "palisadoesfoundation",
    "public lab": "publiclab", "the rust project": "rust-lang", "wikimedia foundation": "wikimedia",
    "zarr": "zarr-developers",
}


def direct(names):
    return {owner: owner for owner in names.split()}


LFX.update(direct("""
cilium cloudnative-pg coredns cri-o crossplane devfile in-toto istio kagent kgateway knative konveyor
krkn-chaos kuadrant kubearmor kubeedge kubeflow kubescape kubestellar kubevela kubewarden kyverno linkerd
meshery microcks opencost openeverest openkruise openyurt prometheus strimzi wasmedge
"""))
LFX.update({"cloudnativepg": "cloudnative-pg", "kubernetes": "kubernetes", "kube-burner": "kube-burner"})
OUTREACHY.update(direct("""
bioconductor bokeh camicroscope ceph chaoss conda-forge git gnome jupyterhub kernelci libreoffice
mdanalysis nixos numfocus ocaml odk-x openrefine openstack oppia parsl qemu scikit-image servo systemd
ushahidi wagtail
"""))


def build(read):
    index = {}

    def add(owner, program, period, ref):
        if owner and "/" not in owner:
            index.setdefault(owner, {}).setdefault(program, {}).setdefault(period, ref)

    for year in YEARS:
        orgs = json.loads(read(f"https://summerofcode.withgoogle.com/api/program/{year}/organizations/"))
        if len(orgs) < 100:
            raise ValueError(f"Incomplete GSoC roster for {year}")
        for org in orgs:
            slug = org["slug"]
            url = urlsplit(org.get("source_code") or "")
            owner, _, repo = url.path.strip("/").lower().partition("/")
            if slug == "python-software-foundation":
                owner = "python"
            elif url.hostname != "github.com" or not re.fullmatch(r"[a-z0-9-]+", owner) or owner == "search":
                continue
            elif repo and GSOC_ALIASES.get(slug) != owner and owner.replace("-", "") != slug.replace("-", ""):
                # One specific repository hosted by e.g. Google is insufficient evidence.
                continue
            add(owner, "gsoc", str(year), slug)

        for month in ("06" if year == 2025 else "05", "12"):
            cohort = f"{year}-{month}"
            page = read(f"https://www.outreachy.org/alums/{cohort}/")
            names = re.findall(r"<br>([^<\n]+) mentor\(s\):", page, flags=re.I)
            if not names:
                raise ValueError(f"Missing Outreachy cohort {cohort}")
            for name in names:
                add(OUTREACHY.get(html.unescape(name).strip().lower()), "outreachy", cohort, cohort)

    year = term = None
    terms = set()
    for line in read("https://raw.githubusercontent.com/cncf/mentoring/main/programs/README.md").splitlines():
        if match := re.fullmatch(r"#### (\d{4})", line.strip()):
            year, term = int(match[1]), None
        elif line.startswith("##### ") and year in YEARS:
            heading = line[6:].strip()
            anchor = re.sub(r"[^\w -]", "", heading.lower()).replace(" ", "-")
            if year == 2022 and heading.startswith("Term 3:"):
                anchor += "-1"
            term = f"{year} {heading.removeprefix(str(year) + ' ').split(':')[0]}"
            terms.add(term)
        elif term and line.startswith("|"):
            title = line.split("|")[1].strip().lstrip("[").split("]")[0].removeprefix("CNCF - ")
            project = re.split(r":| - ", title, maxsplit=1)[0].strip().lower()
            add(LFX.get(project), "lfx", term, anchor)
    if len(terms) != 3 * len(YEARS):
        raise ValueError("Unexpected CNCF term count")
    return index


if __name__ == "__main__":
    with httpx.Client(timeout=30, follow_redirects=True) as client:
        history = build(lambda url: client.get(url).raise_for_status().text)
    OUTPUT.write_text("{\n" + ",\n".join(
        f"  {json.dumps(owner)}: {json.dumps(record, sort_keys=True)}" for owner, record in sorted(history.items())
    ) + "\n}\n")
    print(f"Indexed {len(history)} GitHub owners")
