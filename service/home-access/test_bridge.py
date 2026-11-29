import unittest
import socket
import tempfile
import threading
from pathlib import Path
from bridge import Router, Dlna, UnixServer, status_both, open_both, close_both

class Driver:
 def __init__(self, value, after=None): self.value=value; self.after=after; self.writes=0; self.closes=0
 def read(self): return self.value
 def open(self): self.writes+=1; self.value=self.after
 def close(self): self.closes+=1; self.value=self.after

class BridgeTests(unittest.TestCase):
 def test_idempotent_and_partial(self):
  router=Driver(True); dlna=Driver(False,True)
  self.assertEqual(open_both(router,dlna),{'network':'open','dlna':'open'})
  self.assertEqual((router.writes,dlna.writes),(0,1))
 def test_status_and_close_closed_loop(self):
  router=Driver(True,False); dlna=Driver(False,False)
  self.assertEqual(status_both(router,dlna),{'network':'open','dlna':'blocked'})
  self.assertEqual(close_both(router,dlna),{'network':'blocked','dlna':'blocked'})
  self.assertEqual((router.closes,dlna.closes),(1,0))
 def test_unknown_never_writes_and_false_readback_not_success(self):
  router=Driver(None);dlna=Driver(False,None)
  self.assertEqual(open_both(router,dlna),{'network':'unknown','dlna':'unknown'})
  self.assertEqual((router.writes,dlna.writes),(0,1))
  router2=Driver(None);dlna2=Driver(True,None)
  self.assertEqual(close_both(router2,dlna2),{'network':'unknown','dlna':'unknown'})
  self.assertEqual((router2.closes,dlna2.closes),(0,1))
 def test_unix_http_bridge_accepts_status_open_and_close(self):
  with tempfile.TemporaryDirectory() as tmp:
   router=Driver(True,False);dlna=Driver(False,True);sock_path=str(Path(tmp)/'access.sock')
   server=UnixServer(sock_path,router,dlna)
   worker=threading.Thread(target=server.serve_forever,daemon=True);worker.start()
   def post(path):
    with socket.socket(socket.AF_UNIX,socket.SOCK_STREAM) as client:
     client.connect(sock_path);client.sendall(f'POST {path} HTTP/1.0\r\nContent-Length: 2\r\n\r\n{{}}'.encode())
     chunks=[]
     while True:
      chunk=client.recv(4096)
      if not chunk:break
      chunks.append(chunk)
     return b''.join(chunks)
   try:
    r_status=post('/status')
    self.assertIn(b'200 OK',r_status);self.assertIn(b'"network":"open"',r_status);self.assertIn(b'"dlna":"blocked"',r_status)
    r_open=post('/open')
    self.assertIn(b'"network":"open"',r_open);self.assertIn(b'"dlna":"open"',r_open)
    r_close=post('/close')
    self.assertIn(b'"network":"blocked"',r_close)
   finally:server.shutdown();server.server_close();worker.join()
 def test_router_fixed_destination_and_actions(self):
  calls=[]
  def runner(argv,timeout): calls.append(argv);return (0,'open')
  router=Router('/key','/known',runner);self.assertTrue(router.read());router.close()
  self.assertEqual(calls[0][-2:],['admin@192.168.50.1','status'])
  self.assertEqual(calls[1][-2:],['admin@192.168.50.1','close'])
  with self.assertRaises(ValueError):router.call('status;reboot')
 def test_dlna_starts_and_stops_named_package(self):
  calls=[]
  def runner(argv,timeout):calls.append(argv);return (0,'{"status":"running"}')
  dlna=Dlna(runner);self.assertTrue(dlna.read());dlna.open();dlna.close()
  self.assertEqual(calls[1],['/usr/syno/bin/synopkg','start','MediaServer'])
  self.assertEqual(calls[2],['/usr/syno/bin/synopkg','stop','MediaServer'])
  self.assertIsNone(Dlna(lambda *args:(1,'bad json')).read())

if __name__ == '__main__':unittest.main()
