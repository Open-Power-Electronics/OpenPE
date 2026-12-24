// OpenPE contributors 2026 | CERN-OHL-W-2.0 | Film_P27.5 fit model | See NOTICE.txt
SetFactory("OpenCASCADE");
Cylinder(1) = {0,0,-3.4,0,0,3.8,0.42};
Cylinder(2) = {27.5,0,-3.4,0,0,3.8,0.42};
Box(3) = {-2.25,-4.5,0.4,32,9,16.8};
Box(4) = {-1.95,-4.2,17.2,31.4,8.4,0.27};
Box(5) = {2.4,-3.4,17.47,0.34,6.8,0.03};
Box(6) = {3.35,-3.4,17.47,0.34,6.8,0.03};
Save "enclosure.step";
