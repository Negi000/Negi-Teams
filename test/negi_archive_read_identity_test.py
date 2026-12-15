from pathlib import Path
import sys
import unittest
sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
from negi_archive_read_session import original_file_identity

class Placement:
    def __init__(self, kind="file", identity=None):
        self.kind=kind;self.identity=identity or ["4294967297", "19"];self.calls=[]
    def resolve(self, path, kind):
        self.calls.append(("resolve",path,kind))
        if self.kind!=kind: raise ValueError("reference kind")
    def match_identity(self, path, identity):
        self.calls.append(("match",path,identity))
        if identity!=self.identity: raise ValueError("origin native identity differs")

class OriginalFileIdentity(unittest.TestCase):
    def test_canonical_original_identity_is_forwarded_without_reading_live_path(self):
        p=Placement()
        self.assertEqual(original_file_identity(p,"C:/absent/setup/progress",{"dev":"4294967297","ino":"19"}),{"matches":True})
        self.assertEqual(p.calls[-1],("match","C:/absent/setup/progress",p.identity))
    def test_wrong_native_identity_and_directory_reject(self):
        for p,identity in [(Placement(),{"dev":"1","ino":"20"}),(Placement("directory"),{"dev":"4294967297","ino":"19"})]:
            with self.assertRaises(ValueError): original_file_identity(p,"C:/origin/progress",identity)
    def test_directory_identity_checks_the_original_directory_kind_and_id(self):
        identity={"dev":"4294967297","ino":"19"}
        p=Placement("directory")
        self.assertEqual(original_file_identity(p,"C:/origin/workflow",identity,"directory"),{"matches":True})
        self.assertEqual(p.calls,[("resolve","C:/origin/workflow","directory"),("match","C:/origin/workflow",p.identity)])
        with self.assertRaises(ValueError): original_file_identity(Placement(),"C:/origin/workflow",identity,"directory")
        with self.assertRaises(ValueError): original_file_identity(p,"C:/origin/workflow",{**identity,"ino":"20"},"directory")
    def test_noncanonical_unknown_or_overflow_identity_rejects_before_resolution(self):
        for value in [{"dev":"01","ino":"19"},{"dev":"-1","ino":"19"},{"dev":"١","ino":"19"},
                      {"dev":"18446744073709551616","ino":"19"},{"dev":"1","ino":"19","extra":0}]:
            p=Placement()
            with self.assertRaises(ValueError): original_file_identity(p,"C:/origin/progress",value)
            self.assertEqual(p.calls,[])

if __name__=="__main__": unittest.main()
