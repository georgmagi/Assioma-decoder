"""Native-window startup contract, without opening a GUI in pytest."""
import ast
from pathlib import Path
from types import SimpleNamespace


def test_recorder_window_starts_fullscreen():
    source = Path(__file__).resolve().parents[1] / "recorder_app.py"
    tree = ast.parse(source.read_text())
    calls = [node for node in ast.walk(tree) if isinstance(node, ast.Call)
             and isinstance(node.func, ast.Attribute) and node.func.attr == "create_window"
             and isinstance(node.func.value, ast.Name) and node.func.value.id == "webview"]
    assert len(calls) == 1
    call = ast.Expression(calls[0])
    options = eval(compile(call, str(source), "eval"), {
        "webview": SimpleNamespace(create_window=lambda *args, **kwargs: kwargs),
        "url": "http://127.0.0.1:1/",
    })
    assert options.get("fullscreen") is True
