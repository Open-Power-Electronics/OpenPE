// OpenPE contributors 2026 | CERN-OHL-W-2.0 | HCM_1411 fit model | See NOTICE.txt
SetFactory("OpenCASCADE");
Box(1) = {-6.88,0.23,0,2.36,5.04,0.52};
Box(2) = {4.52,-5.27,0,2.36,5.04,0.52};
Box(3) = {-7.25,-6.35,0.52,14.5,12.7,10.4};
Box(4) = {-6.95,-6.05,10.92,13.9,12.1,0.18};
Cylinder(5) = {-5.4,4.3,11.1,0,0,0.03,0.69};
Save "enclosure.step";
